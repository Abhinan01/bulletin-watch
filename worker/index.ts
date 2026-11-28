import { sourceReader } from './http.ts';
import { fetchPublication } from './source.ts';
import { expandRevision, latest, publish } from './store.ts';
import type { Env } from './store.ts';
import { deliver, mailReady, manage, subscribe } from './mail.ts';

function reply(code: number, data: unknown = {}) {
  return Response.json(data, {status: code, headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}});
}
async function refresh(env: Env) {
  const now = Date.now();
  const lease = await env.DB.prepare(`INSERT INTO source_check VALUES(1,?,'checking') ON CONFLICT(id) DO UPDATE
    SET attempted_at=excluded.attempted_at,outcome='checking' WHERE source_check.attempted_at<? AND (source_check.outcome!='checking' OR source_check.attempted_at<?)`).bind(now,now-55000,now-180000).run();
  if (!lease.meta.changes) return;
  try {
    const observed=await latest(env.DB);
    await publish(env.DB,await fetchPublication(observed,await sourceReader(env.DB)),observed);
    await env.DB.prepare("UPDATE source_check SET outcome='verified' WHERE attempted_at=?").bind(now).run();
  } catch (error) {
    const reason = error instanceof Error ? error.message.slice(0,120) : 'Source check failed';
    await env.DB.prepare('UPDATE source_check SET outcome=? WHERE attempted_at=?').bind(reason,now).run();
  }
}
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      if (url.pathname === '/api/bulletins' && request.method === 'GET') {
        const current = await latest(env.DB);
        return reply(200,{...current, emailEnabled: mailReady(env)});
      }
      if (!['/api/subscribe','/api/manage'].includes(url.pathname)) return reply(404);
      if (request.method !== 'POST') return reply(405);
      if (request.headers.get('Origin') !== url.origin) return reply(403);
      if (!request.headers.get('Content-Type')?.startsWith('application/json')) return reply(415);
      if (Number(request.headers.get('Content-Length')) > 2048) return reply(413);
      const bytes = await request.text();
      if (bytes.length > 2048) return reply(413);
      let body;
      try { body = JSON.parse(bytes); } catch { return reply(400); }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return reply(400);
      if(url.pathname==='/api/manage' && body.action==='preferences') {
        if(Object.keys(body).length!==2 || typeof body.token!=='string' || !/^[a-f0-9]{64}$/.test(body.token)) return reply(400);
        const selected=await env.DB.prepare('SELECT pref_group,category,area,manual,path FROM subscriptions WHERE token=? AND confirmed_at IS NOT NULL').bind(body.token).first();
        return selected?reply(200,selected):reply(410);
      }
      if (url.pathname === '/api/manage') return reply(await manage(body,env));
      const code = await subscribe(body,env);
      if (code === 202) ctx.waitUntil(deliver(env));
      return reply(code);
    } catch { return reply(503); }
  },
  async scheduled(event: ScheduledController, env: Env) {
    try { await refresh(env); }
    finally {
      if (new Date(event.scheduledTime).getUTCMinutes()===0) {
        await env.DB.prepare('DELETE FROM mail WHERE COALESCE(sent_at,delivery_uncertain_at)<?').bind(Date.now()-30*86400000).run();
        await env.DB.prepare('DELETE FROM subscriptions WHERE confirmed_at IS NULL AND requested_at<?').bind(Date.now()-48*3600000).run();
      }
      await expandRevision(env);
      await deliver(env);
    }
  }
} satisfies ExportedHandler<Env>;
