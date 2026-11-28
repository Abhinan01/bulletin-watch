import { category, normalize, selectionFacts, type Chart, type Edition, type Selection } from './bulletin.ts';
const normText=(s:string)=>s.toLowerCase().replace(/\s+/g,' ').trim();
function chartFacts(chart:Chart) {
  return Object.entries(chart.rows).map(([row,values])=>[normalize(row),category(row).id,
    chart.columns.map((c,i)=>[normalize(c),values[i]]).sort()]).sort();
}
export function editionFacts(e:Edition) {
  return JSON.stringify([
    ...[e.family,e.employment].flatMap(g=>[chartFacts(g.filing),chartFacts(g.final)]),
    e.notes?.map(n=>[n.category,normalize(n.column ?? ''),normText(n.text)]).sort() ?? null,
    ...(['family','employment'] as const).map(g=>{
      const c=e.uscis?.[g];return c ? [c.chart,!!c.currentOrLaterFinal,Object.entries(c.overrides ?? {}).sort()] : e.uscisPending?.[g] ? 'pending' : null;
    })
  ]);
}
export function eventFor(e:Edition,old:Edition|undefined,s:Selection) {
  if(!old) return 'monthly';
  const next=selectionFacts(e,s), before=selectionFacts(old,s);
  const rows=(f:typeof next)=>JSON.stringify([...[f.filing,f.final].map(c=>[c.value,normalize(c.column ?? ''),normalize(c.label ?? '')]),f.notes?.map(normText).sort() ?? null]);
  if(rows(next)!==rows(before)) return 'correction';
  if(next.kind!==before.kind || next.exception!==before.exception) return 'uscis';
  if(s.path==='adjustment' && !next.kind && !!e.uscisPending?.[s.pref_group]!==!!old.uscisPending?.[s.pref_group]) return 'uscis';
}
