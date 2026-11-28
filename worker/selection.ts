import { currentMonth, paths, readCell, type Publication, type Selection } from '../src/lib/bulletin.ts';
export function validSelection(body:Record<string,unknown>,p:Publication):Selection|undefined {
  const {month,group,category,area,manual,path}=body;
  if ((group!=='family' && group!=='employment') || typeof category!=='string' || typeof area!=='string' ||
      typeof manual!=='boolean' || typeof path!=='string' || !Object.hasOwn(paths,path)) return;
  const e=p.editions.find(e=>e.month===month && e.month>=currentMonth());
  if(!e || ![e[group].filing,e[group].final].every(c=>readCell(c,category,area,manual).value)) return;
  const officialArea=manual ? readCell(e[group].final,category,area,true).column! : area;
  return {pref_group:group,category,area:officialArea,manual:Number(manual),path:path as keyof typeof paths};
}
