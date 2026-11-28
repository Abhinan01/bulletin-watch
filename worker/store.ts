import { renderAlert } from '../src/lib/email.ts';
import { publicationWrites } from '../src/lib/publication-update.ts';
import seed from '../src/data/verified.json' with { type: 'json' };
import { paths } from '../src/lib/bulletin.ts';
import type { Edition, Group, Publication } from '../src/lib/bulletin.ts';
export interface Env { DB: D1Database; ASSETS: Fetcher; MAILAPP_SECRET?: string; MAILAPP_URL?: string; MAIL_ENABLED?:string; PUBLIC_ORIGIN?: string }
export interface Subscriber {
  id: number; email: string; pref_group: Group; category: string; area: string;
  manual: number; path: keyof typeof paths; token: string; confirmed_at: number | null;
}
export const initial: Publication = seed;
export async function latest(db: D1Database): Promise<Publication> {
  const payload = await db.prepare('SELECT payload FROM publication WHERE id=1').first<string>('payload');
  if (!payload) return initial;
  const data:Publication=JSON.parse(payload);
  if (data.checkedAt===initial.checkedAt) for(const e of data.editions) {
    const seedEdition=initial.editions.find(row=>row.month===e.month);
    e.notes ??= seedEdition?.notes;
  }
  return data;
}
export async function publish(db: D1Database, next: Publication) {
  const baseline=await db.prepare('INSERT OR IGNORE INTO publication VALUES(1,?,?)').bind(next.checkedAt,JSON.stringify(next)).run();
  if(baseline.meta.changes) return;
  const previous = await latest(db);
  const writes = publicationWrites(previous,next,initial.checkedAt);
  if (writes.length) await db.batch(writes.map(w => db.prepare(w.sql).bind(...w.values)));
}
export async function expandRevision(env: Env) {
  const r = await env.DB.prepare('SELECT * FROM revisions WHERE done=0 ORDER BY id LIMIT 1').first<{id:number;edition:string;previous:string|null;cursor:number;created:number;prior_month:string|null;checked_at:string|null}>();
  if (!r) return;
  const { results } = await env.DB.prepare('SELECT * FROM subscriptions WHERE id>? AND confirmed_at<=? AND changed_at<=? ORDER BY id LIMIT 20').bind(r.cursor,r.created,r.created).all<Subscriber>();
  const e: Edition = JSON.parse(r.edition);
  const old = r.previous ? JSON.parse(r.previous) : undefined;
  const jobs = [];
  for (const s of results) {
    const mail=renderAlert({edition:e,original:old,prior:r.prior_month ? JSON.parse(r.prior_month) : undefined,selection:s,
      origin:env.PUBLIC_ORIGIN!,token:s.token,checkedAt:r.checked_at ?? new Date(r.created).toISOString()});
    if (mail) jobs.push(env.DB.prepare('INSERT OR IGNORE INTO mail(subscriber,event,subject,body,html) SELECT id,?,?,?,? FROM subscriptions WHERE id=? AND changed_at<=?')
      .bind('revision-' + r.id, mail.subject, mail.body, mail.html, s.id,r.created));
  }
  jobs.push(env.DB.prepare('UPDATE revisions SET cursor=?,done=? WHERE id=? AND cursor=?')
    .bind(results.at(-1)?.id ?? r.cursor, Number(results.length < 20), r.id, r.cursor));
  await env.DB.batch(jobs);
}
