import { currentMonth, paths, readCell } from '../src/lib/bulletin.ts';
import { latest } from './store.ts';
import type { Env } from './store.ts';

const hour = 3600000;
export function mailReady(env: Env) {
  return !!(env.AGENTMAIL_API_KEY && env.MAIL_INBOX && env.PUBLIC_ORIGIN && /^https:\/\/[a-z0-9.-]+\.workers\.dev$/.test(env.PUBLIC_ORIGIN));
}
export async function subscribe(body: Record<string, unknown>, env: Env) {
  const expected = ['email','month','group','category','area','manual','path'];
  if (Object.keys(body).length !== expected.length || expected.some(k => !Object.hasOwn(body,k))) return 400;
  const { group, month, category, area, manual, path } = body;
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) || !['family','employment'].includes(String(group)) ||
      typeof category !== 'string' || typeof area !== 'string' || typeof manual !== 'boolean' || typeof path !== 'string' || !Object.hasOwn(paths,path)) return 400;
  const e = (await latest(env.DB)).editions.find(e => e.month === month && e.month >= currentMonth());
  if (!e || ![e[group as 'family'|'employment'].filing,e[group as 'family'|'employment'].final].every(chart => readCell(chart,category,area,manual).value)) return 400;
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
      ON CONFLICT(subscriber,event) DO UPDATE SET body=excluded.body,available=0,attempts=0`)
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
  if (Object.keys(body).length !== 2 || typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) return 400;
  if (action === 'unsubscribe') {
    await env.DB.prepare('DELETE FROM subscriptions WHERE token=?').bind(token).run();
    return 200;
  }
  if (action !== 'confirm') return 400;
  const now = Date.now();
  const result = await env.DB.prepare('UPDATE subscriptions SET confirmed_at=COALESCE(confirmed_at,?) WHERE token=? AND (confirmed_at IS NOT NULL OR requested_at>?)')
    .bind(now,token,now-48*hour).run();
  return result.meta.changes ? 200 : 410;
}

type Transport = (env: Env, message: { email:string; subject:string; body:string; html:string; event:string }) => Promise<void>;
const projectInbox: Transport = async (env, message) => {
  const url = 'https://api.agentmail.to/v0/inboxes/' + encodeURIComponent(env.MAIL_INBOX!) + '/messages/send';
  const response = await fetch(url, {
    method:'POST', signal:AbortSignal.timeout(15000),
    headers:{Authorization:'Bearer ' + env.AGENTMAIL_API_KEY, 'Content-Type':'application/json'},
    body:JSON.stringify({to:[message.email],subject:message.subject,text:message.body,html:message.html || undefined,track_opens:false})
  });
  if (!response.ok) throw Error('Email provider declined delivery');
};
export async function deliver(env: Env, send: Transport = projectInbox) {
  if (!mailReady(env)) return;
  const day = new Date().toISOString().slice(0,10);
  const {results} = await env.DB.prepare(`SELECT m.id,m.event,m.subject,m.body,m.html,m.attempts,s.email FROM mail m JOIN subscriptions s ON s.id=m.subscriber
    WHERE m.available<=? ORDER BY m.id LIMIT 4`).bind(Date.now()).all<{id:number;event:string;subject:string;body:string;html:string;attempts:number;email:string}>();
  for (const job of results) {
    const lease = Date.now()+5*60000;
    const claimed = await env.DB.prepare('UPDATE mail SET available=?,attempts=attempts+1 WHERE id=? AND available<=?').bind(lease,job.id,Date.now()).run();
    if (!claimed.meta.changes) continue;
    const budget = await env.DB.prepare('INSERT INTO daily_usage(day,sends) VALUES(?,1) ON CONFLICT(day) DO UPDATE SET sends=sends+1 WHERE sends<90').bind(day).run();
    if (!budget.meta.changes) break;
    try {
      await send(env,job);
      await env.DB.prepare("UPDATE mail SET available=9007199254740991,body='',html='',subject='' WHERE id=? AND available=?").bind(job.id,lease).run();
    } catch {
      const delay = Math.min(24*hour, 900000 * 2**Math.min(job.attempts,7));
      await env.DB.prepare('UPDATE mail SET available=? WHERE id=? AND available=?').bind(Date.now()+delay,job.id,lease).run();
    }
  }
}
