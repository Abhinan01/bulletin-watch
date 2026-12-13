import { editionFacts } from './changes.ts';
import type { Edition, Publication } from './bulletin.ts';
export interface Write { sql:string; values:(string|number|null)[] }
export function previousMonth(month:string) {
  const date=new Date(month+'-01T12:00:00Z');
  date.setUTCMonth(date.getUTCMonth()-1);
  return date.toISOString().slice(0,7);
}

export function archiveQuery(editions:Edition[]) {
  const months=[...new Set(editions.flatMap(e=>[e.month,previousMonth(e.month)]))];
  return {sql:'SELECT edition FROM edition_history WHERE month IN ('+months.map(()=>'?').join(',')+')',values:months};
}

// The Worker and operator importer share a compare-and-swap on the previous
// check time. Revisions and the public snapshot are committed in one D1 batch.
export function publicationWrites(previous:Publication, next:Publication, bundledTime:string, now=Date.now(), history:Edition[]=[]): Write[] {
  if (next.checkedAt <= previous.checkedAt) return [];
  const writes: Write[] = [];
  for(const departed of previous.editions.filter(e=>!next.editions.some(n=>n.month===e.month))) {
    writes.push({sql:'INSERT OR REPLACE INTO edition_history SELECT ?,? WHERE (SELECT checked_at FROM publication WHERE id=1)=?',
      values:[departed.month,JSON.stringify(departed),previous.checkedAt]});
  }
  for (const edition of next.editions) {
    const old = previous.editions.find(e => e.month === edition.month) ?? history.find(e=>e.month===edition.month);
    if (old && editionFacts(edition)===editionFacts(old)) continue;
    const priorMonth=previousMonth(edition.month);
    const prior=[...next.editions,...previous.editions,...history].find(e=>e.month===priorMonth);
    writes.push({
      sql: 'INSERT INTO revisions(month,edition,previous,created,prior_month,checked_at) SELECT ?,?,?,?,?,? WHERE COALESCE((SELECT checked_at FROM publication WHERE id=1),?)=?',
      values:[edition.month,JSON.stringify(edition),old ? JSON.stringify(old):null,now,prior ? JSON.stringify(prior) : null,next.checkedAt,bundledTime,previous.checkedAt]
    });
  }
  writes.push({
    sql:'INSERT INTO publication(id,checked_at,payload) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET checked_at=excluded.checked_at,payload=excluded.payload WHERE publication.checked_at=?',
    values:[next.checkedAt,JSON.stringify(next),previous.checkedAt]
  });
  return writes;
}
