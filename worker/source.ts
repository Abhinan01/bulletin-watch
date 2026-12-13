import { areaKey, category, completeCategories, currentMonth, fallbackColumn, indexUrl, isoCutoff, monthName, normalize, uscisUrl } from '../src/lib/bulletin.ts';
import type { Chart, Edition, Group, Kind, Publication } from '../src/lib/bulletin.ts';

import { activeMarkup, plain, bulletinNotes, mergeUscisGuidance, inspectUscisGuidance, parseUscisGuidance, uscisMonthlyLink } from './guidance.ts';

export function discover(html: string, now: Date) {
  const current = currentMonth(now);
  const next = new Date(current + '-01T12:00:00Z');
  next.setUTCMonth(next.getUTCMonth() + 1);
  const months = [current, next.toISOString().slice(0,7)];
  // Only resolve links for the two target months. The archive contains hundreds.
  const links = [...activeMarkup(html).matchAll(/<a\b[^>]*\shref\s*=\s*["']([^"']+)["'][^>]*>/gi)].map(m => m[1]);
  return months.flatMap((month, i) => {
    const slug = monthName(month).toLowerCase().replace(' ', '-');
    const matches = new Set<string>();
    for (const href of links) {
      if (!href.includes('visa-bulletin-for-' + slug + '.html')) continue;
      const url = new URL(href,indexUrl);
      if (url.origin === 'https://travel.state.gov' && !url.username && !url.password &&
          /^\/content\/travel\/en\/legal\/visa-law0\/visa-bulletin\/\d{4}\//.test(url.pathname) &&
          url.pathname.endsWith('/visa-bulletin-for-' + slug + '.html')) matches.add(url.origin + url.pathname);
    }
    if (matches.size>1) throw Error('Conflicting links for the same bulletin');
    if (!matches.size && i === 0) throw Error('Current bulletin absent from official index');
    return [...matches].map(source => ({month,source}));
  });
}
export function parseEdition(html: string, month: string, source: string): Edition {
  html=activeMarkup(html);
  const titles = [...html.matchAll(/<(h1|title)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map(m => plain(m[2]).toLowerCase());
  const labels=titles.flatMap(t=>[...t.matchAll(/\bvisa bulletin for ([a-z]+ \d{4})\b/g)].map(m=>m[1]));
  const expected=monthName(month).toLowerCase();
  if (!labels.length || labels.some(label=>label!==expected)) throw Error('Bulletin month mismatch');
  const parsed = { family: {}, employment: {} } as Record<Group, Record<Kind, Chart>>;
  let previousEnd = 0;
  for (const table of html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)) {
    const lead = plain(html.slice(previousEnd, table.index));
    previousEnd = table.index + table[0].length;
    const headings = [...lead.matchAll(/(?:[AB]\.\s*)?(FINAL ACTION DATES FOR|DATES FOR FILING(?: OF)?)\s+(FAMILY[-\s]*SPONSORED|EMPLOYMENT[-\s]*BASED)\s+(?:PREFERENCE CASES|VISA APPLICATIONS)/gi)];
    const heading = headings.at(-1);
    if (!heading) continue;
    const group: Group = /^family/i.test(heading[2]) ? 'family' : 'employment';
    const kind: Kind = /^final/i.test(heading[1]) ? 'final' : 'filing';
    if (parsed[group][kind]) throw Error('Ambiguous chart heading');
    const grid = [...table[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(row =>
      [...row[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map(cell => plain(cell[1])));
    const [header, ...body] = grid;
    if (!header || normalize(header[0]) !== (group === 'family' ? 'familysponsored' : 'employmentbased')) throw Error('Unexpected chart group');
    const columns = header.slice(1);
    if (!columns.every(Boolean) || !columns.some(c => normalize(c) === normalize(fallbackColumn)) || new Set(columns.map(areaKey)).size !== columns.length) throw Error('Unrecognized chart columns');
    const rows: Record<string, string[]> = Object.create(null);
    const seen = new Set<string>();
    for (const [label,...values] of body) {
      const id = category(label ?? '').id;
      if (!id || seen.has(id) || values.length !== columns.length || values.some(v => v !== 'C' && v !== 'U' && !isoCutoff(v))) throw Error('Invalid cutoff row');
      seen.add(id); rows[label] = values;
    }
    if (!completeCategories(group,seen)) throw Error('Incomplete preference table');
    parsed[group][kind] = { columns, rows };
  }
  if (![parsed.family, parsed.employment].every(g => g.filing && g.final)) throw Error('Incomplete bulletin');
  return { month, source, notes:bulletinNotes(html), ...parsed };
}
export type Reader = (url:string)=>Promise<{html:string;url:string}>;
export async function fetchPublication(previous:Publication | undefined, read:Reader, now=new Date(),
  report?:(source:'State'|'USCIS',issue:string)=>void):Promise<Publication> {
  const checkedAt=now.toISOString();
  let editions:Edition[]=previous?.editions.map(e=>({...e,verifiedAt:e.verifiedAt ?? previous.checkedAt,...mergeUscisGuidance(e)})) ?? [];
  let dosChecked=false;
  try {
    const refs=discover((await read(indexUrl)).html,now);
    const verified=[];
    for(const ref of refs) {
      const e=parseEdition((await read(ref.source)).html,ref.month,ref.source);
      const old=editions.find(x=>x.month===e.month);
      verified.push({...e,verifiedAt:checkedAt,...mergeUscisGuidance(old)});
    }
    editions=verified; dosChecked=true;
  } catch (error) {
    report?.('State',error instanceof Error ? error.message : 'Unavailable');
    // Keep the complete last verified State snapshot and its original check time.
  }
  let choicesChecked=false;
  try {
    const index=await read(uscisUrl);
    let linkedError:string|undefined;
    for(const e of editions) {
      // The index announces the choice. Its linked monthly page often only reproduces tables.
      const announcement=inspectUscisGuidance(index.html,e.month,index.url,checkedAt);
      let guidance:ReturnType<typeof parseUscisGuidance>=announcement;
      if(!announcement.hasAnnouncement) {
        try {
          const link=uscisMonthlyLink(index.html,e.month,index.url);
          if(!link) continue;
          const page=await read(link);
          guidance=parseUscisGuidance(page.html,e.month,page.url,checkedAt);
          for(const group of ['family','employment'] as const) {
            const choice=guidance.choices[group];
            if(choice && announcement.finalException(group)) choice.currentOrLaterFinal=true;
          }
        } catch (error) {
          // Keep independent decisions from the other month, but never report
          // a fully successful check when a linked page actually failed.
          linkedError ??= error instanceof Error ? error.message : 'Linked guidance unavailable';
          continue;
        }
      }
      Object.assign(e,mergeUscisGuidance(e,guidance));
      if(Object.keys(guidance.choices).length || Object.keys(guidance.pending).length) choicesChecked=true;
    }
    if(linkedError || !choicesChecked) report?.('USCIS',linkedError ?? 'No dated decision verified');
  } catch (error) {
    report?.('USCIS',error instanceof Error ? error.message : 'Unavailable');
  }
  if (!editions.length || !dosChecked && !choicesChecked) throw Error('No official source verified');
  return {checkedAt,editions};
}
