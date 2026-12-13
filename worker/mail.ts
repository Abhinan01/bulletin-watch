import { renderSubscriptionEmail } from '../src/lib/email.ts';
import { validSelection } from './selection.ts';
import { sendMail, type Transport } from './relay.ts';
import { latest, renderQueuedAlert, type Env, type Subscriber } from './store.ts';
import { operatorDetails } from './operator.ts';
import { confirmationLifetime, hour, managementLifetime, privateKey, tokenDigest, tokenPattern } from './links.ts';
import { TERMS_VERSION } from '../src/lib/terms.ts';

const consentVersion='alerts-v2';
const closed=Number.MAX_SAFE_INTEGER;

export function mailReady(env: Env) {
  return !!(env.MAIL_ENABLED==='true' && env.MAILAPP_SECRET && env.MAILAPP_SECRET.length>=32 &&
    /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(env.MAILAPP_URL ?? '') &&
    /^https:\/\/[a-z0-9.-]+\.workers\.dev$/.test(env.PUBLIC_ORIGIN ?? '') && operatorDetails(env));
}

function normalizeEmail(value:unknown) {
  const email=typeof value==='string'?value.trim().toLowerCase():'';
  const [local,domain,...extra]=email.split('@');
  if(!domain || extra.length || email.length>254 || local.length>64) return;
  if(!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local) || local.startsWith('.') || local.endsWith('.') || local.includes('..')) return;
  const labels=domain.split('.');
  if(labels.length<2 || labels.some(label=>!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return;
  return email;
}

const approved='EXISTS(SELECT 1 FROM signup_cooldown WHERE email_key=? AND grant_id=?)';
async function requestGrant(env:Env,email:string,now:number){
  const emailKey=await privateKey(env.MAILAPP_SECRET!,'signup',email);
  const grant=crypto.randomUUID(), cutoff=now-hour;
  const statement=env.DB.prepare(`INSERT INTO signup_cooldown
    SELECT ?,?,? WHERE (SELECT count(*) FROM signup_cooldown WHERE requested_at>?)<30
    ON CONFLICT(email_key) DO UPDATE SET requested_at=excluded.requested_at,grant_id=excluded.grant_id
    WHERE signup_cooldown.requested_at<=?`).bind(emailKey,now,grant,cutoff,cutoff);
  return {statement,match:[emailKey,grant]};
}

const resetJob=`ON CONFLICT(subscriber,event) DO UPDATE SET available=0,attempts=0,delivery_key=NULL,
  sent_at=NULL,delivery_uncertain_at=NULL,delivery_started_at=NULL`;

type OnQueued = (id:number)=>void;
export async function requestManagement(body:Record<string,unknown>,env:Env,onQueued?:OnQueued){
  const email=normalizeEmail(body.email);
  if(Object.keys(body).length!==2 || !email) return 400;
  if(!mailReady(env)) return 503;
  const {statement,match}=await requestGrant(env,email,Date.now());
  const [,queued]=await env.DB.batch<{id:number}>([
    statement,
    env.DB.prepare(`INSERT INTO mail(subscriber,event)
      SELECT id,'manage' FROM subscriptions WHERE id=(
        SELECT id FROM subscriptions WHERE email=? AND confirmed_at IS NOT NULL ORDER BY id LIMIT 1
      ) AND ${approved} ${resetJob} RETURNING id`).bind(email,...match)
  ]);
  if(queued.results[0]) onQueued?.(queued.results[0].id);
  return 202;
}

export async function subscribe(body: Record<string, unknown>, env: Env, onQueued?: OnQueued) {
  const expected=['email','month','group','category','area','manual','path','acceptedTermsVersion'];
  if(Object.keys(body).length!==expected.length || expected.some(key=>!Object.hasOwn(body,key))) return 400;
  if (body.acceptedTermsVersion !== TERMS_VERSION) return 400;
  const email=normalizeEmail(body.email);
  if(!email) return 400;
  const preference=validSelection(body,await latest(env.DB));
  if(!preference) return 400;
  if(!mailReady(env)) return 503;

  const {pref_group,category,area,manual,path}=preference;
  const now=Date.now(), {statement,match}=await requestGrant(env,email,now);
  const selection='email=? AND pref_group=? AND category=? AND area=? AND manual=? AND path=?';
  const selected=[email,pref_group,category,area,manual,path];
  const [,,,queued]=await env.DB.batch<{id:number}>([
    statement,
    env.DB.prepare(`INSERT INTO subscriptions(email,pref_group,category,area,manual,path,requested_at,consent_version,terms_version)
      SELECT ?,?,?,?,?,?,?,?,? WHERE ${approved}
      ON CONFLICT(email,pref_group,category,area,manual,path) DO UPDATE SET
      requested_at=excluded.requested_at,consent_version=excluded.consent_version,terms_version=excluded.terms_version
      WHERE confirmed_at IS NULL`)
      .bind(...selected,now,consentVersion,TERMS_VERSION,...match),
    env.DB.prepare(`DELETE FROM subscription_links WHERE purpose='confirm' AND subscriber IN
      (SELECT id FROM subscriptions WHERE ${selection} AND confirmed_at IS NULL AND ${approved})`)
      .bind(...selected,...match),
    env.DB.prepare(`INSERT INTO mail(subscriber,event)
      SELECT id,CASE WHEN confirmed_at IS NULL THEN 'confirm' ELSE 'manage' END
      FROM subscriptions WHERE ${selection} AND ${approved}
      ${resetJob} RETURNING id`)
      .bind(...selected,...match)
  ]);
  // Confirmed addresses can recover an expired management link using the same form.
  // Existing, new and rate-limited addresses get the same public response.
  if(queued.results[0]) onQueued?.(queued.results[0].id);
  return 202;
}

const linkOwner="SELECT subscriber FROM subscription_links WHERE digest=? AND purpose='manage' AND expires_at>?";
export async function manage(body:Record<string,unknown>,env:Env):Promise<{code:number;data?:unknown}> {
  const {action,token}=body;
  if((action!=='update' && Object.keys(body).length!==2) || typeof token!=='string' || !tokenPattern.test(token)) return {code:400};
  const digest=await tokenDigest(token), now=Date.now();
  if(action==='confirm'){
    const result=await env.DB.prepare(`UPDATE subscriptions SET confirmed_at=? WHERE confirmed_at IS NULL AND requested_at>?
      AND id=(SELECT subscriber FROM subscription_links WHERE digest=? AND purpose='confirm' AND expires_at>?)`)
      .bind(now,now-confirmationLifetime,digest,now).run();
    return {code:result.meta.changes?200:410};
  }
  if(action==='preferences'){
    const data=await env.DB.prepare(`SELECT pref_group,category,area,manual,path FROM subscriptions
      WHERE confirmed_at IS NOT NULL AND id=(${linkOwner})`).bind(digest,now).first();
    return data?{code:200,data}:{code:410};
  }
  if(action==='unsubscribe' || action==='delete'){
    const owner=`SELECT email FROM subscriptions WHERE confirmed_at IS NOT NULL AND id=(${linkOwner})`;
    const where=action==='unsubscribe'?`id=(${linkOwner}) AND confirmed_at IS NOT NULL`:`email=(${owner})`;
    const result=await env.DB.prepare('DELETE FROM subscriptions WHERE '+where).bind(digest,now).run();
    return {code:result.meta.changes?200:410};
  }
  if(action!=='update') return {code:400};
  const allowed=['action','token','month','group','category','area','manual','path'];
  if(Object.keys(body).length!==allowed.length || allowed.some(key=>!Object.hasOwn(body,key))) return {code:400};
  const selection=validSelection(body,await latest(env.DB));
  if(!selection) return {code:400};
  const {pref_group,category,area,manual,path}=selection;
  const values=[pref_group,category,area,manual,path];
  const changed='(pref_group,category,area,manual,path) != (?,?,?,?,?)';
  try{
    // Compare the old row within the transaction. Saving an unchanged form must
    // preserve both queued bulletins and eligibility for ongoing revision scans.
    const updated=await env.DB.batch([
      env.DB.prepare(`DELETE FROM mail WHERE sent_at IS NULL AND delivery_uncertain_at IS NULL AND subscriber=(
        SELECT id FROM subscriptions WHERE confirmed_at IS NOT NULL AND id=(${linkOwner}) AND ${changed})`)
        .bind(digest,now,...values),
      env.DB.prepare(`UPDATE subscriptions SET pref_group=?,category=?,area=?,manual=?,path=?,
        changed_at=CASE WHEN ${changed} THEN ? ELSE changed_at END WHERE confirmed_at IS NOT NULL AND id=(${linkOwner})`)
        .bind(...values,...values,now,digest,now)
    ]);
    return {code:updated[1].meta.changes?200:410};
  }catch(error){if(String(error).includes('UNIQUE')) return {code:409};throw error;}
}

interface Queued extends Subscriber { event:string; delivery_key:string; attempts:number }
const activeJob=`FROM mail m JOIN subscriptions s ON s.id=m.subscriber
  WHERE m.id=? AND m.available=? AND ((m.event='confirm' AND s.confirmed_at IS NULL AND s.requested_at>?)
    OR (m.event!='confirm' AND s.confirmed_at IS NOT NULL))`;

async function outgoing(env:Env,job:Queued,token:string) {
  if (job.event === 'confirm' || job.event === 'manage') {
    return renderSubscriptionEmail(job.event, job, env.PUBLIC_ORIGIN, token);
  }
  return renderQueuedAlert(env,job.event,job,token);
}

export async function deliver(env:Env,send:Transport=sendMail,requestedId?:number) {
  if(!mailReady(env)) return;
  const now=Date.now();
  if(requestedId===undefined) await env.DB.prepare('UPDATE mail SET available=?,delivery_uncertain_at=?,delivery_started_at=NULL WHERE delivery_started_at IS NOT NULL AND available<=?')
    .bind(closed,now,now).run();
  // Keep each subscription's revisions in order through retries and concurrent
  // dispatches. Confirmations, management links and other subscribers can proceed.
  // HTTP requests can dispatch only the link they just queued. Only the
  // scheduled Worker services the full backlog and recovers expired leases.
  const requested=requestedId===undefined?'':"m.id=? AND m.event IN ('confirm','manage') AND ";
  const {results}=await env.DB.prepare(`SELECT m.id FROM mail m WHERE ${requested}m.available<=? AND NOT EXISTS(
    SELECT 1 FROM relay_pause WHERE until_ms>? AND (kind='all' OR m.event NOT IN ('confirm','manage')))
    AND (m.event IN ('confirm','manage') OR NOT EXISTS(
      SELECT 1 FROM mail earlier WHERE earlier.subscriber=m.subscriber AND earlier.id<m.id
        AND earlier.event GLOB 'revision-*' AND earlier.sent_at IS NULL AND earlier.delivery_uncertain_at IS NULL))
    ORDER BY (m.event IN ('confirm','manage')) DESC,m.id LIMIT 3`)
    .bind(...(requestedId===undefined?[now,now]:[requestedId,now,now])).all<{id:number}>();
  for(const {id} of results){
    const lease=Date.now()+300000;
    const claimed=await env.DB.prepare('UPDATE mail SET available=?,attempts=attempts+1,delivery_key=COALESCE(delivery_key,?) WHERE id=? AND available<=? AND delivery_started_at IS NULL')
      .bind(lease,crypto.randomUUID(),id,Date.now()).run();
    if(!claimed.meta.changes) continue;
    const job=await env.DB.prepare('SELECT s.*,m.event,m.delivery_key,m.attempts '+activeJob)
      .bind(id,lease,Date.now()-confirmationLifetime).first<Queued>();
    if(!job){await env.DB.prepare('DELETE FROM mail WHERE id=? AND available=?').bind(id,lease).run();continue;}
    const purpose=job.event==='confirm'?'confirm':'manage';
    const token=await privateKey(env.MAILAPP_SECRET!,'link/'+purpose,job.delivery_key);
    const message=await outgoing(env,job,token);
    if(!message){await env.DB.prepare('DELETE FROM mail WHERE id=? AND available=?').bind(id,lease).run();continue;}
    const digest=await tokenDigest(token);
    const expires=purpose==='confirm'?job.requested_at+confirmationLifetime:Date.now()+managementLifetime;
    await env.DB.prepare(`INSERT INTO subscription_links SELECT ?,s.id,?,? ${activeJob}
      ON CONFLICT(digest) DO UPDATE SET expires_at=excluded.expires_at`)
      .bind(digest,purpose,expires,id,lease,Date.now()-confirmationLifetime).run();
    // Only a relay call has an ambiguous outcome. A crash during preparation
    // leaves a retryable lease. Recheck consent and claim dispatch atomically.
    const started=Date.now();
    const allowed=await env.DB.prepare(`UPDATE mail SET delivery_started_at=?
      WHERE id=(SELECT m.id ${activeJob}) AND delivery_key=? AND delivery_started_at IS NULL AND available>?`)
      .bind(started,id,lease,started-confirmationLifetime,job.delivery_key,started).run();
    if(!allowed.meta.changes) continue;
    const status=await send(env,{...message,email:job.email,delivery_key:job.delivery_key,event:job.event}).catch(()=>'uncertain' as const);
    if(status==='quota' || status==='reserved'){
      const until=Date.now()+30*60000;
      await env.DB.batch([
        env.DB.prepare('INSERT OR REPLACE INTO relay_pause VALUES(?,?)').bind(status==='quota'?'all':'alerts',until),
        env.DB.prepare('UPDATE mail SET available=?,delivery_started_at=NULL WHERE id=? AND available=?').bind(until,id,lease)
      ]);
      break;
    }
    if(status==='retry'){
      const delay=Math.min(24*hour,60000*2**Math.min(job.attempts,10));
      await env.DB.prepare('UPDATE mail SET available=?,delivery_started_at=NULL WHERE id=? AND available=?').bind(Date.now()+delay,id,lease).run();
      continue;
    }
    const stamp=status==='uncertain'?'delivery_uncertain_at':'sent_at';
    await env.DB.prepare(`UPDATE mail SET available=?,${stamp}=?,delivery_started_at=NULL WHERE id=? AND available=?`)
      .bind(closed,Date.now(),id,lease).run();
  }
}
