import { editionFacts } from './changes.ts';
import { previousMonth, usableEdition, type Edition, type Publication } from './bulletin.ts';
export interface Write { sql:string; values:(string|number|null)[] }

export function archiveQuery(editions:Edition[]) {
  const months=[...new Set(editions.flatMap(e=>[e.month,previousMonth(e.month)]))];
  return {sql:'SELECT month,edition FROM edition_history WHERE month IN ('+months.map(()=>'?').join(',')+')',values:months};
}

export function archivedEdition(month:string, payload:string):Edition | undefined {
  try {
    const edition:Edition=JSON.parse(payload);
    if (edition.month===month && edition.verifiedAt && usableEdition(edition)) return edition;
  } catch { /* A broken comparison must not hide the current bulletin. */ }
}

export function readHistory(rows:{month:string;edition:string}[], editions:Edition[]) {
  const history:Edition[]=[];
  for(const {month,edition} of rows) {
    const saved=archivedEdition(month,edition);
    if(saved) history.push(saved);
    // A corrupt record for a returning edition is not evidence of a new month.
    else if(editions.some(e=>e.month===month)) throw Error('Cannot verify previously published month '+month);
  }
  return history;
}

// The Worker and operator importer share a compare-and-swap on the previous
// check time. Revisions and the public snapshot are committed in one D1 batch.
export function publicationWrites(previous:Publication, next:Publication, bundledTime:string, now=Date.now(), history:Edition[]=[]): Write[] {
  if (!(Date.parse(next.checkedAt) > Date.parse(previous.checkedAt))) return [];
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
