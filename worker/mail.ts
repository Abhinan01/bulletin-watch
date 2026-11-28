import { validSelection } from './selection.ts';
import { sendMail, type Transport, type Outgoing } from './relay.ts';
import { latest, upgradeQueuedAlert } from './store.ts';
import type { Env } from './store.ts';

const hour = 3600000;
export function mailReady(env: Env) {
  return !!(env.MAIL_ENABLED==='true' && env.MAILAPP_SECRET && env.MAILAPP_SECRET.length>=32 &&
    /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(env.MAILAPP_URL ?? '') && env.PUBLIC_ORIGIN && /^https:\/\/[a-z0-9.-]+\.workers\.dev$/.test(env.PUBLIC_ORIGIN));
}
export async function subscribe(body: Record<string, unknown>, env: Env) {
  const expected = ['email','month','group','category','area','manual','path'];
  if (Object.keys(body).length !== expected.length || expected.some(k => !Object.hasOwn(body,k))) return 400;
  const { group, category, area, manual, path } = body;
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (email.length>254 || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email) || !validSelection(body,await latest(env.DB))) return 400;
  if (!mailReady(env)) return 503;
  const now = Date.now();
  const token = crypto.randomUUID().replaceAll('-','') + crypto.randomUUID().replaceAll('-','');
  const bodyText = ['Confirm your Bulletin Watch subscription for ' + category + '.',
    'You will receive every new monthly bulletin and changes to your row.',
    'Confirm within 48 hours: ' + env.PUBLIC_ORIGIN + '/manage/#confirm/' + token,
    'If you did not request this email, you can ignore it.'].join('\n\n');
  // The insert and enqueue share a transaction. Concurrent requests cannot bypass the limits.
  const changes = await env.DB.batch([
    env.DB.prepare(`INSERT INTO subscriptions(email,pref_group,category,area,manual,path,token,requested_at)
      SELECT ?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM subscriptions WHERE requested_at>?)<30
      AND NOT EXISTS(SELECT 1 FROM subscriptions WHERE email=? AND requested_at>?)
      ON CONFLICT(email,pref_group,category,area,manual,path) DO UPDATE SET token=excluded.token,requested_at=excluded.requested_at
      WHERE confirmed_at IS NULL AND requested_at<?`)
      .bind(email,group,category,area,Number(manual),path,token,now,now-hour,email,now-hour,now-hour),
    env.DB.prepare(`INSERT INTO mail(subscriber,event,subject,body) SELECT id,'confirm',?,? FROM subscriptions WHERE token=?
      ON CONFLICT(subscriber,event) DO UPDATE SET body=excluded.body,available=0,attempts=0,delivery_key=NULL,sent_at=NULL,delivery_uncertain_at=NULL,delivery_started_at=NULL`)
      .bind('Confirm your Bulletin Watch subscription',bodyText,token)
  ]);
  if (!changes[0].meta.changes) {
    const existing = await env.DB.prepare('SELECT 1 FROM subscriptions WHERE email=? AND pref_group=? AND category=? AND area=? AND manual=? AND path=?')
      .bind(email,group,category,area,Number(manual),path).first();
    if (existing) return 202;
    return 429;
  }
  return 202;
}

export async function manage(body: Record<string,unknown>, env: Env) {
  const { action,token } = body;
  if ((action!=='update' && Object.keys(body).length !== 2) || typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) return 400;
  if (action === 'unsubscribe') {
    await env.DB.prepare('DELETE FROM subscriptions WHERE token=?').bind(token).run();
    return 200;
  }
  if(action==='delete') {
    await env.DB.prepare('DELETE FROM subscriptions WHERE email=(SELECT email FROM subscriptions WHERE token=? AND confirmed_at IS NOT NULL)').bind(token).run();
    return 200;
  }
  if(action==='update') {
    const allowed=['action','token','month','group','category','area','manual','path'];
    if(Object.keys(body).length!==allowed.length || allowed.some(k=>!Object.hasOwn(body,k))) return 400;
    const selection=validSelection(body,await latest(env.DB));
    if(!selection) return 400;
    const {pref_group,category,area,manual,path}=selection, now=Date.now();
    try {
      const updated=await env.DB.batch([
        env.DB.prepare('UPDATE subscriptions SET pref_group=?,category=?,area=?,manual=?,path=?,changed_at=? WHERE confirmed_at IS NOT NULL AND token=?').bind(pref_group,category,area,manual,path,now,token),
        env.DB.prepare("DELETE FROM mail WHERE subscriber=(SELECT id FROM subscriptions WHERE token=? AND changed_at=?) AND body!=''").bind(token,now)
      ]);
      return updated[0].meta.changes?200:410;
    } catch(error) { if(String(error).includes('UNIQUE')) return 409; throw error; }
  }
  if (action !== 'confirm') return 400;
  const now = Date.now();
  const result = await env.DB.prepare('UPDATE subscriptions SET confirmed_at=COALESCE(confirmed_at,?) WHERE token=? AND (confirmed_at IS NOT NULL OR requested_at>?)')
    .bind(now,token,now-48*hour).run();
  return result.meta.changes ? 200 : 410;
}

export async function deliver(env:Env,send:Transport=sendMail) {
  if(!mailReady(env)) return;
  const now=Date.now();
  // An expired lease with a dispatch marker could have reached MailApp.
  await env.DB.prepare("UPDATE mail SET available=9007199254740991,body='',html='',subject='',delivery_uncertain_at=?,delivery_started_at=NULL WHERE delivery_started_at IS NOT NULL AND available<=?")
    .bind(now,now).run();
  const {results}=await env.DB.prepare(`SELECT m.id,(m.event!='confirm' AND m.html='') AS legacy FROM mail m WHERE m.available<=? AND NOT EXISTS(
    SELECT 1 FROM relay_pause WHERE until_ms>? AND (kind='all' OR m.event!='confirm'))
    ORDER BY (m.event='confirm') DESC,m.id LIMIT 3`).bind(now,now).all<{id:number;legacy:number}>();
  for(const {id,legacy} of results) {
    const lease=Date.now()+300000;
    const claimed=await env.DB.prepare('UPDATE mail SET available=?,attempts=attempts+1,delivery_key=COALESCE(delivery_key,?),delivery_started_at=? WHERE id=? AND available<=? AND delivery_started_at IS NULL')
      .bind(lease,crypto.randomUUID(),Date.now(),id,Date.now()).run();
    if(!claimed.meta.changes) continue;
    if(legacy) await upgradeQueuedAlert(env,id);
    // Read the current payload and confirmation state only after claiming the job.
    const job=await env.DB.prepare(`SELECT m.*,s.email FROM mail m JOIN subscriptions s ON s.id=m.subscriber
      WHERE m.id=? AND m.available=? AND ((m.event='confirm' AND s.confirmed_at IS NULL AND requested_at>?)
      OR (m.event!='confirm' AND s.confirmed_at IS NOT NULL))`).bind(id,lease,Date.now()-48*hour).first<Outgoing & {attempts:number}>();
    if(!job) {await env.DB.prepare('DELETE FROM mail WHERE id=? AND available=?').bind(id,lease).run();continue;}
    // Only an explicit pre-send reply can be retried. A timeout, broken
    // response, or interrupted MailApp send leaves delivery in doubt.
    const status=await send(env,job).catch(()=>'uncertain' as const);
    if(status==='quota' || status==='reserved') {
      const until=Date.now()+30*60000;
      await env.DB.batch([
        env.DB.prepare('INSERT OR REPLACE INTO relay_pause VALUES(?,?)').bind(status==='quota'?'all':'alerts',until),
        env.DB.prepare('UPDATE mail SET available=?,delivery_started_at=NULL WHERE id=? AND available=?').bind(until,id,lease)
      ]);
      break;
    }
    if(status==='retry') {
      const delay=Math.min(24*hour,60000*2**Math.min(job.attempts,10));
      await env.DB.prepare('UPDATE mail SET available=?,delivery_started_at=NULL WHERE id=? AND available=?').bind(Date.now()+delay,id,lease).run();
      continue;
    }
    if(status==='uncertain') {
      await env.DB.prepare("UPDATE mail SET available=9007199254740991,body='',html='',subject='',delivery_uncertain_at=?,delivery_started_at=NULL WHERE id=? AND available=?")
        .bind(Date.now(),id,lease).run();
      continue;
    }
    await env.DB.prepare("UPDATE mail SET available=9007199254740991,body='',html='',subject='',sent_at=?,delivery_started_at=NULL WHERE id=? AND available=?")
      .bind(Date.now(),id,lease).run();
  }
}
