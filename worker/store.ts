import { eventFor } from '../src/lib/changes.ts';
import { publicationWrites } from '../src/lib/publication-update.ts';
import seed from '../src/data/verified.json' with { type: 'json' };
import { displayCutoff, monthName, paths, readCell, uscisUrl } from '../src/lib/bulletin.ts';
import type { Edition, Group, Publication } from '../src/lib/bulletin.ts';
export interface Env { DB: D1Database; ASSETS: Fetcher; AGENTMAIL_API_KEY?: string; MAIL_INBOX?: string; PUBLIC_ORIGIN?: string }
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
function rowDetails(e: Edition, s: Subscriber) {
  return (['filing','final'] as const).map(kind => {
    const cell = readCell(e[s.pref_group][kind],s.category,s.area,!!s.manual);
    return [cell.column ?? 'Column absent', displayCutoff(cell.value)];
  });
}
export function alert(e: Edition, old: Edition | undefined, s: Subscriber, origin: string) {
  const rows = rowDetails(e,s);
  if (!eventFor(e,old,s)) return;
  const heading = (old ? 'Updated cutoffs' : 'New monthly bulletin') + ' · ' + monthName(e.month);
  const instruction = s.path === 'adjustment' ? 'Check the filing chart designated by USCIS for this month: ' + uscisUrl : s.path === 'consular' ? 'Follow National Visa Center instructions before submitting documents.' : '';
  const lines = [heading, s.category, 'Dates for Filing · ' + rows[0].join(' · '), 'Final Action Dates · ' + rows[1].join(' · '),
    'Compare privately: your priority date must be earlier than the cutoff. Current covers all priority dates. Unavailable means no visa numbers are authorized.',
    instruction, 'Read the bulletin and its category notes: ' + e.source, 'Unsubscribe: ' + origin + '/manage/#unsubscribe/' + s.token];
  return { subject: 'Bulletin Watch · ' + heading, body: lines.filter(Boolean).join('\n\n') };
}
export async function expandRevision(env: Env) {
  const r = await env.DB.prepare('SELECT * FROM revisions WHERE done=0 ORDER BY id LIMIT 1').first<{id:number;edition:string;previous:string|null;cursor:number;created:number}>();
  if (!r) return;
  const { results } = await env.DB.prepare('SELECT * FROM subscriptions WHERE id>? AND confirmed_at<=? ORDER BY id LIMIT 20').bind(r.cursor,r.created).all<Subscriber>();
  const e: Edition = JSON.parse(r.edition);
  const old = r.previous ? JSON.parse(r.previous) : undefined;
  const jobs = [];
  for (const s of results) {
    const mail = alert(e,old,s,env.PUBLIC_ORIGIN!);
    if (mail) jobs.push(env.DB.prepare('INSERT OR IGNORE INTO mail(subscriber,event,subject,body) SELECT id,?,?,? FROM subscriptions WHERE id=?')
      .bind('revision-' + r.id, mail.subject, mail.body, s.id));
  }
  jobs.push(env.DB.prepare('UPDATE revisions SET cursor=?,done=? WHERE id=? AND cursor=?')
    .bind(results.at(-1)?.id ?? r.cursor, Number(results.length < 20), r.id, r.cursor));
  await env.DB.batch(jobs);
}
