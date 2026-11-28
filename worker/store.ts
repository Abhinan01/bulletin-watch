import seed from '../src/data/verified.json' with { type: 'json' };
import { displayCutoff, monthName, paths, readCell, uscisUrl } from '../src/lib/bulletin.ts';
import type { Edition, Group, Publication } from '../src/lib/bulletin.ts';
export interface Env { DB: D1Database; ASSETS: Fetcher; GMAIL_APP_PASSWORD?: string; MAIL_FROM?: string; PUBLIC_ORIGIN?: string }
export interface Subscriber {
  id: number; email: string; pref_group: Group; category: string; area: string;
  manual: number; path: keyof typeof paths; token: string; confirmed_at: number | null;
}
export const initial: Publication = seed;
export async function latest(db: D1Database): Promise<Publication> {
  const payload = await db.prepare('SELECT payload FROM publication WHERE id=1').first<string>('payload');
  return payload ? JSON.parse(payload) : initial;
}
// One D1 batch publishes all checked charts and queues their revisions atomically.
// Matching the previous check time prevents concurrent checks from replaying old data.
export async function publish(db: D1Database, next: Publication) {
  const previous = await latest(db);
  if (next.checkedAt <= previous.checkedAt) return;
  const before = previous.checkedAt;
  const guard = 'COALESCE((SELECT checked_at FROM publication WHERE id=1), ?) = ?';
  const statements = [];
  for (const e of next.editions) {
    const old = previous.editions.find(p => p.month === e.month);
    if (JSON.stringify(e) === JSON.stringify(old)) continue;
    statements.push(db.prepare('INSERT INTO revisions(month,edition,previous,created) SELECT ?,?,?,? WHERE ' + guard)
      .bind(e.month, JSON.stringify(e), old ? JSON.stringify(old) : null, Date.now(), initial.checkedAt, before));
  }
  statements.push(db.prepare('INSERT INTO publication(id,checked_at,payload) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET checked_at=excluded.checked_at,payload=excluded.payload WHERE publication.checked_at=?')
    .bind(next.checkedAt,JSON.stringify(next),before));
  await db.batch(statements);
}
function rowDetails(e: Edition, s: Subscriber) {
  return (['filing','final'] as const).map(kind => {
    const cell = readCell(e[s.pref_group][kind],s.category,s.area,!!s.manual);
    return [cell.column ?? 'Column absent', displayCutoff(cell.value)];
  });
}
export function alert(e: Edition, old: Edition | undefined, s: Subscriber, origin: string) {
  const rows = rowDetails(e,s);
  if (old && JSON.stringify(rows) === JSON.stringify(rowDetails(old,s))) return;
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
