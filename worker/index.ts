import { sourceReader } from './http.ts';
import { stateBrowserReader } from './state-browser.ts';
import { sourceDue } from './schedule.ts';
import { fetchPublication } from './source.ts';
import { archivedPriorEdition, expandRevision, latest, publish } from './store.ts';
import type { Env } from './store.ts';
import { confirmationLifetime, hour } from './links.ts';
import { operatorDetails } from './operator.ts';
import { deliver, mailReady, manage, requestManagement, subscribe } from './mail.ts';

function reply(code: number, data: unknown = {}) {
  return Response.json(data, {status: code, headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}});
}
async function readRequest(request:Request) {
  const reader=request.body?.getReader();
  if(!reader) return '';
  const decoder=new TextDecoder();
  let length=0, text='';
  for(;;){
    const {value,done}=await reader.read();
    if(done) return text+decoder.decode();
    length+=value.length;
    if(length>2048){await reader.cancel();return null;}
    text+=decoder.decode(value,{stream:true});
  }
}
async function refresh(env: Env) {
  const now = Date.now();
  const lease = await env.DB.prepare(`INSERT INTO source_check VALUES(1,?,'checking') ON CONFLICT(id) DO UPDATE
    SET attempted_at=excluded.attempted_at,outcome='checking' WHERE source_check.attempted_at<? AND (source_check.outcome!='checking' OR source_check.attempted_at<?)`).bind(now,now-55000,now-180000).run();
  if (!lease.meta.changes) return;
  const issues:string[]=[];
  const report=(source:string,issue:string)=>issues.push(source+' '+issue.slice(0,70));
  try {
    const observed=await latest(env.DB);
    const read=await sourceReader(env.DB);
    let state:Awaited<ReturnType<typeof stateBrowserReader>>|undefined;
    const publication=await fetchPublication(observed,async url=>{
      if(new URL(url).hostname==='www.uscis.gov') {
        if(env.CHECK_USCIS!=='true') throw Error('disabled');
        return read(url);
      }
      if(env.CHECK_STATE!=='true') throw Error('disabled');
      if(!env.BROWSER) throw Error('missing browser binding');
      state??=await stateBrowserReader(env.DB,env.BROWSER);
      return state(url);
    },new Date(now),report);
    await publish(env.DB,publication,observed);
    const outcome=issues.length?'Partial check. '+issues.join(' / '):'verified';
    await env.DB.prepare("UPDATE source_check SET outcome=? WHERE attempted_at=?").bind(outcome,now).run();
  } catch (error) {
    const reason = issues.length===2 ? issues.join(' / ') : error instanceof Error ? error.message.slice(0,120) : 'Source check failed';
    await env.DB.prepare('UPDATE source_check SET outcome=? WHERE attempted_at=?').bind(reason,now).run();
  }
}
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const operator=operatorDetails(env);
    const local=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
    if(!local && (env.PUBLIC_ENABLED!=='true' || !operator)) return new Response('Bulletin Watch is paused.',{status:503});
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      if (url.pathname==='/api/operator' && request.method==='GET') return reply(200,operator ?? null);
      if (url.pathname === '/api/bulletins' && request.method === 'GET') {
        const current = await latest(env.DB);
        const priorEdition = await archivedPriorEdition(env.DB, current.editions);
        return reply(200,{...current, priorEdition, emailEnabled: mailReady(env)});
      }
      if (!['/api/subscribe','/api/manage'].includes(url.pathname)) return reply(404);
      if (request.method !== 'POST') return reply(405);
      if (request.headers.get('Origin') !== url.origin) return reply(403);
      if (request.headers.get('Content-Type')?.split(';',1)[0].trim().toLowerCase() !== 'application/json') return reply(415);
      if (Number(request.headers.get('Content-Length')) > 2048) return reply(413);
      const bytes = await readRequest(request);
      if (bytes===null) return reply(413);
      let body;
      try { body = JSON.parse(bytes); } catch { return reply(400); }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return reply(400);
      if(url.pathname==='/api/manage' && body.action!=='request'){
        const result=await manage(body,env);
        return reply(result.code,result.data);
      }
      const onQueued=(id:number)=>ctx.waitUntil(deliver(env,undefined,id));
      const code=url.pathname==='/api/manage'?await requestManagement(body,env,onQueued):await subscribe(body,env,onQueued);
      return reply(code);
    } catch { return reply(503); }
  },
  async scheduled(event: ScheduledController, env: Env) {
    if(env.PUBLIC_ENABLED!=='true' || !operatorDetails(env)) return;
    // Keep stages ordered, but let queued mail progress even if an earlier
    // operation fails. Report errors to the scheduler after all stages finish.
    const errors:unknown[]=[];
    const run=async (task:()=>Promise<unknown>)=>{
      try { await task(); } catch(error) { errors.push(error); }
    };
    if((env.CHECK_STATE==='true' || env.CHECK_USCIS==='true') && sourceDue(event.scheduledTime)) await run(()=>refresh(env));
    if (new Date(event.scheduledTime).getUTCMinutes()===0) {
      const now=Date.now(), receiptCutoff=now-30*24*hour;
      await run(()=>env.DB.batch([
        env.DB.prepare('DELETE FROM mail WHERE sent_at<? OR delivery_uncertain_at<?').bind(receiptCutoff,receiptCutoff),
        env.DB.prepare('DELETE FROM subscriptions WHERE confirmed_at IS NULL AND requested_at<=?').bind(now-confirmationLifetime),
        env.DB.prepare('DELETE FROM subscription_links WHERE expires_at<=?').bind(now),
        env.DB.prepare('DELETE FROM signup_cooldown WHERE requested_at<=?').bind(now-hour)
      ]));
    }
    await run(()=>expandRevision(env));
    await run(()=>deliver(env));
    if(errors.length===1) throw errors[0];
    if(errors.length) throw new AggregateError(errors,'Multiple scheduled operations failed');
  }
} satisfies ExportedHandler<Env>;
