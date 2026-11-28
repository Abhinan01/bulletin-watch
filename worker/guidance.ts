import { monthName, type BulletinNote, type FilingChoice, type Group } from '../src/lib/bulletin.ts';

export function plain(html: string) {
  return html.replace(/<!--[\s\S]*?-->/g,'').replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi,' ')
    .replace(/<(?:br\b[^>]*|\/p|\/div)>/gi,' ').replace(/<[^>]*>/g,'')
    .replace(/&nbsp;|&#160;|&#xa0;/gi,' ').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'")
    .replace(/&(?:rsquo|lsquo);/gi,"'").replace(/&(?:ndash|mdash);/gi,'–').replace(/\s+/g,' ').replace(/([a-z])-\s+(?=[a-z])/gi,'$1-').trim();
}
const blockPattern = /<(p|li|h[1-6])\b[^>]*>([\s\S]*?)<\/\1>/gi;
export function bulletinNotes(html: string): BulletinNote[] {
  const blocks = [...html.matchAll(blockPattern)].map(m=>plain(m[2]));
  const notes: BulletinNote[] = [];
  let section = '';
  for (const text of blocks) {
    if (/^(?:[A-Z]\.\s*)?SCHEDULED EXPIRATION.*RELIGIOUS WORKERS/i.test(text)) { section='religious'; continue; }
    if (/^(?:[A-Z]\.\s*)?U\.S\. GOVERNMENT EMPLOYEE SPECIAL IMMIGRANT VISAS/i.test(text)) { section='siv'; continue; }
    if (/^[A-Z]\.\s|^FOR THE LATEST|^Department of State Publication|^CA\/VO/i.test(text)) section='';
    if (/F2A numbers.*EXEMPT.*per.country limit/i.test(text)) notes.push({category:'F2A',text});
    else if (/^\*?Employment Third Preference Other Workers Category/i.test(text)) notes.push({category:'EB-3 Other Workers',text});
    else if (/^Since the EW final action date/i.test(text)) notes.push({category:'EB-3 Other Workers',text});
    else if (section==='religious' && /(?:SR visas|non-minister|religious workers)/i.test(text)) {
      const factual=text.split(/(?<=\.)\s+/).filter(sentence=>!/(?:likely|in the event|if extended)/i.test(sentence)).join(' ');
      if(factual) notes.push({category:'EB-4 Religious Workers',text:factual});
    }
    else if (section==='siv' && /National Defense Authorization Act/i.test(text)) notes.push({category:'EB-4',text});
    else if (/^[B-Z]\.\s+.*(?:F2[A-B]|EB-?[1-5]|PREFERENCE CATEGORY|SPECIFIC COUNTRY|RETROGRESSION|UNAVAILABILITY|EXCEPTION|EXPIRATION)/i.test(text)) throw Error('New bulletin section requires review');
    else if (/^\*+\s*\S/.test(text)) throw Error('Unrecognized bulletin footnote requires review');
  }
  return notes;
}
export function uscisMonthlyLink(html:string,month:string,source:string) {
  const label = monthName(month).toLowerCase();
  for (const a of html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const url = new URL(a[1],source);
    if (url.origin !== 'https://www.uscis.gov') continue;
    if ((plain(a[2]).toLowerCase().includes(label) || url.pathname.endsWith(label.replace(' ','-'))) &&
        /when-to-file|adjustment-of-status-filing-chart/.test(url.pathname) && url.href!==source) return url.href;
  }
}
export function parseChoices(html:string,month:string,source:string,verifiedAt:string) {
  const result: Partial<Record<Group,FilingChoice>> = {};
  const blocks=[...html.matchAll(blockPattern)].map(m=>plain(m[2]));
  const target=monthName(month).toLowerCase();
  const namedMonth=/\b(?:January|February|March|April|May|June|July|August|September|October|November|December) 20\d\d\b/i;
  let period='', group:Group|undefined;
  const exceptionPeriods=new Set<string>();
  const statements: Record<Group,string[]>={family:[],employment:[]};
  for (const block of blocks) {
    const date=block.match(namedMonth)?.[0].toLowerCase();
    if (date && /filing charts|when to file|visa bulletin for/i.test(block) && !/must use|may use/i.test(block)) { period=date; group=undefined; }
    if (/current/i.test(block) && /final action dates/i.test(block) && /later than/i.test(block) && /dates for filing/i.test(block) && /may (?:file|use)/i.test(block)) {
      exceptionPeriods.add(date ?? period);
      continue;
    }
    if (/for (?:all )?family.sponsored/i.test(block)) group='family';
    if (/for (?:all )?employment.based/i.test(block)) group='employment';
    if (group && (date ?? period)===target && /must use|may use|except|however/i.test(block)) statements[group].push(block);
  }
  for (const g of ['family','employment'] as const) {
    const lines=statements[g];
    if (!lines.length) continue;
    const text=lines.join(' ');
    const base=[...text.matchAll(/must use (?:the )?(Dates for Filing|Final Action Dates) chart/gi)];
    if (!base.length) continue;
    const kind=(s:string)=>/^final/i.test(s)?'final' as const:'filing' as const;
    const decision:FilingChoice={chart:kind(base[0][1]),source,verifiedAt};
    const exception=/(?:except(?:ion)?(?: for)?|however|but)\b/i.test(text);
    if (exception || base.length>1) {
      const specific=/\b(F1|F2A|F2B|F3|F4|EB-[1-4])\b[^.!?]{0,160}?(?:must|may) use (?:the )?(Final Action Dates|Dates for Filing) chart/i.exec(text);
      if (specific && base.length<=2) decision.overrides={[specific[1].toUpperCase()]:kind(specific[2])};
      else continue; // Ambiguous exception: preserve the previous verified decision.
    }
    decision.currentOrLaterFinal=exceptionPeriods.has('') || exceptionPeriods.has(target);
    result[g]=decision;
  }
  return result;
}
