import { renderAlert } from '../src/lib/email.ts';
import { eventFor } from '../src/lib/changes.ts';
import { archiveQuery, previousMonth, publicationWrites } from '../src/lib/publication-update.ts';
import seed from '../src/data/verified.json' with { type: 'json' };
import { currentMonth, isoCutoff, paths } from '../src/lib/bulletin.ts';
import { mergeUscisGuidance } from './guidance.ts';
import type { Edition, Group, Publication } from '../src/lib/bulletin.ts';
export interface Env extends Cloudflare.Env { MAILAPP_SECRET?: string; MAILAPP_URL?: string }
export interface Subscriber {
  id: number; email: string; pref_group: Group; category: string; area: string;
  manual: number; path: keyof typeof paths; confirmed_at: number | null; requested_at: number;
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
// Keep comparison data separate from the editions offered for signup and polling.
export async function archivedPriorEdition(db: D1Database, editions: Edition[]): Promise<Edition | undefined> {
  const current = currentMonth();
  const prior = previousMonth(current);
  if (!editions.some(e => e.month === current) || editions.some(e => e.month === prior)) return;
  try {
    const payload = await db.prepare('SELECT edition FROM edition_history WHERE month=?').bind(prior).first<string>('edition');
    if (!payload) return;
    const archived: Edition = JSON.parse(payload);
    if (archived.month !== prior || !archived.verifiedAt || !Number.isFinite(Date.parse(archived.verifiedAt))) return;
    if (!archived.source.startsWith('https://travel.state.gov/')) return;
    for (const group of [archived.family, archived.employment]) {
      for (const chart of [group.filing, group.final]) {
        if (!Array.isArray(chart.columns) || !chart.columns.length ||
            !chart.columns.every(column => typeof column === 'string' && column.trim())) return;
        const rows = Object.values(chart.rows);
        if (!rows.length || rows.some(values => !Array.isArray(values) || values.length !== chart.columns.length ||
            values.some(value => typeof value !== 'string' || !['C', 'U'].includes(value) && !isoCutoff(value)))) return;
      }
    }
    return archived;
  } catch {
    // A missing or unreadable archive should never hide the latest bulletin.
    return;
  }
}
export async function publish(db: D1Database, next: Publication, observed?:Publication) {
  const baseline=await db.prepare('INSERT OR IGNORE INTO publication VALUES(1,?,?)').bind(next.checkedAt,JSON.stringify(next)).run();
  if(baseline.meta.changes) return;
  const previous = observed ?? await latest(db);
  const historyQuery=archiveQuery(next.editions);
  const archive=await db.prepare(historyQuery.sql).bind(...historyQuery.values).all<{edition:string}>();
  const history:Edition[]=archive.results.map(r=>JSON.parse(r.edition));
  const editions=next.editions.map(edition=>{
    if(previous.editions.some(e=>e.month===edition.month)) return edition;
    const old=history.find(e=>e.month===edition.month);
    if(!old) return edition;
    const guidance=mergeUscisGuidance(old,{choices:edition.uscis ?? {},pending:edition.uscisPending ?? {}});
    return {...edition,...guidance};
  });
  const writes = publicationWrites(previous,{...next,editions},initial.checkedAt,Date.now(),history);
  if (writes.length) await db.batch(writes.map(w => db.prepare(w.sql).bind(...w.values)));
}
type RevisionSelection = Pick<Subscriber,'id'|'pref_group'|'category'|'area'|'manual'|'path'>;
interface Revision {id:number;edition:string;previous:string|null;cursor:number;created:number;prior_month:string|null;checked_at:string|null}
function revisionEmail(r:Revision, s:Subscriber, origin:string, token:string) {
  return renderAlert({edition:JSON.parse(r.edition),original:r.previous ? JSON.parse(r.previous):undefined,
    prior:r.prior_month ? JSON.parse(r.prior_month):undefined,selection:s,origin,token,
    checkedAt:r.checked_at ?? new Date(r.created).toISOString()});
}
export async function renderQueuedAlert(env:Env,event:string,subscriber:Subscriber,token:string) {
  const id=Number(event.match(/^revision-(\d+)$/)?.[1]);
  if(!Number.isInteger(id)) return;
  const revision=await env.DB.prepare('SELECT * FROM revisions WHERE id=?').bind(id).first<Revision>();
  return revision && revisionEmail(revision,subscriber,env.PUBLIC_ORIGIN!,token);
}
export async function expandRevision(env: Env) {
  const r = await env.DB.prepare('SELECT * FROM revisions WHERE done=0 ORDER BY id LIMIT 1').first<Revision>();
  if (!r) return;
  const { results } = await env.DB.prepare('SELECT id,pref_group,category,area,manual,path FROM subscriptions WHERE id>? AND confirmed_at<=? AND changed_at<=? ORDER BY id LIMIT 20').bind(r.cursor,r.created,r.created).all<RevisionSelection>();
  const current=JSON.parse(r.edition), previous=r.previous ? JSON.parse(r.previous) : undefined;
  const jobs = results.filter(s=>eventFor(current,previous,s)).map(s=>env.DB.prepare('INSERT OR IGNORE INTO mail(subscriber,event) SELECT id,? FROM subscriptions WHERE id=? AND confirmed_at<=? AND changed_at<=?')
    .bind('revision-'+r.id,s.id,r.created,r.created));
  jobs.push(env.DB.prepare('UPDATE revisions SET cursor=?,done=? WHERE id=? AND cursor=?')
    .bind(results.at(-1)?.id ?? r.cursor, Number(results.length < 20), r.id, r.cursor));
  await env.DB.batch(jobs);
}
