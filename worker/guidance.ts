import { monthName, normalize, type BulletinNote, type Edition, type FilingChoice, type Group, type SourceVerification } from '../src/lib/bulletin.ts';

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
    // This statutory definition is a subparagraph of the family introduction.
    // Keep holding unfamiliar F2B headings and changes to this allocation for review.
    if (/^B\.\s*\(F2B\) Unmarried Sons and Daughters \(21 years of age or older\) of Permanent Residents:\s*23% of the overall second preference limitation\.$/i.test(text)) continue;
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
export function parseUscisGuidance(html:string,month:string,source:string,verifiedAt:string) {
  const {choices,pending}=inspectUscisGuidance(html,month,source,verifiedAt);
  return {choices,pending};
}
export function inspectUscisGuidance(html:string,month:string,source:string,verifiedAt:string) {
  const choices: Partial<Record<Group,FilingChoice>> = {};
  const pending: Partial<Record<Group,SourceVerification>> = {};
  const blocks=[...html.matchAll(blockPattern)].map(m=>plain(m[2]));
  const target=monthName(month).toLowerCase();
  const namedMonth=/\b(?:January|February|March|April|May|June|July|August|September|October|November|December) 20\d\d\b/gi;
  let period='', group:Group|undefined;
  const exceptionPeriods=new Set<string>();
  const statements: Record<Group,string[]>={family:[],employment:[]};
  for (const block of blocks) {
    const dates=[...new Set(block.toLowerCase().match(namedMonth) ?? [])];
    if(dates.length>1) continue;
    const date=dates[0];
    const family=/family.sponsored/i.test(block), employment=/employment.based/i.test(block);
    const directGroup:Group|undefined=family===employment?undefined:family?'family':'employment';
    const pendingText=/(?:has not yet (?:confirmed|announced|determined|designated|selected)|(?:chart (?:choice|selection|determination)|filing charts?).{0,35}(?:pending|has not yet been (?:announced|determined|confirmed)))/i.test(block) &&
      /(?:which chart|filing chart|chart (?:choice|selection|determination))/i.test(block);
    if (date && /filing charts|when to file|visa bulletin for/i.test(block) && !/must use|may use/i.test(block) && !pendingText) {
      period=date;
      group=undefined;
    }
    if (directGroup && /for (?:all )?(?:family.sponsored|employment.based)/i.test(block)) group=directGroup;
    const applicableGroups:Group[]=directGroup?[directGroup]:family&&employment?['family','employment']:group?[group]:['family','employment'];
    if ((date ?? period)===target && pendingText) {
      for(const preferenceGroup of applicableGroups) pending[preferenceGroup]={source,verifiedAt};
      continue;
    }
    if (/current/i.test(block) && /final action dates/i.test(block) && /later than/i.test(block) && /dates for filing/i.test(block) && /may (?:file|use)/i.test(block)) {
      for(const preferenceGroup of directGroup?[directGroup]:['family','employment']) exceptionPeriods.add((date ?? period)+'/'+preferenceGroup);
      continue;
    }
    if (group && (date ?? period)===target && /must use|may use|except|however/i.test(block)) statements[group].push(block);
  }
  // An ambiguous announcement still rules out replacing it with a linked page.
  const hasAnnouncement=Object.keys(pending).length>0 ||
    Object.values(statements).some(lines=>lines.some(line=>/must use|may use/i.test(line)));
  const finalException=(g:Group)=>exceptionPeriods.has('/'+g) || exceptionPeriods.has(target+'/'+g);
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
      const categories=['F1','F2A','F2B','F3','F4','EB-1','EB-2','EB-3 Other Workers','EB-3','EB-4 Religious Workers','EB-4',
        'EB-5 Unreserved','EB-5 Rural','EB-5 High Unemployment','EB-5 Infrastructure'];
      const pattern=new RegExp('(?:except(?: for)?|however,?)\\s+('+categories.join('|')+')\\s+(?:applicants?\\s+)?(?:must|may) use (?:the )?(Final Action Dates|Dates for Filing) chart(?=[.!]|$)','gi');
      const matched=[...text.matchAll(pattern)];
      if (matched.length!==1 || base.length>2) continue;
      const [ , row, chart ]=matched[0];
      const category=categories.find(c=>normalize(c)===normalize(row))!;
      decision.overrides={[category]:kind(chart)};
    }
    decision.currentOrLaterFinal=finalException(g);
    // Conflicting statements for the same group cannot verify a new status.
    if (pending[g]) delete pending[g];
    else choices[g]=decision;
  }
  return {choices,pending,hasAnnouncement,finalException};
}
export function mergeUscisGuidance(previous?: Edition, observed?: ReturnType<typeof parseUscisGuidance>) {
  const uscis = {...previous?.uscis};
  const uscisPending = {...previous?.uscisPending};
  for (const group of ['family', 'employment'] as const) {
    const choice = observed?.choices[group];
    const pending = observed?.pending[group];
    if (choice) {
      uscis[group] = choice;
      delete uscisPending[group];
    } else if (pending) {
      uscisPending[group] = pending;
      delete uscis[group];
    } else if (uscis[group] && uscisPending[group]) {
      // Older snapshots could contain both. Keep the most recent agency evidence.
      if (Date.parse(uscis[group].verifiedAt) > Date.parse(uscisPending[group].verifiedAt)) delete uscisPending[group];
      else delete uscis[group];
    }
  }
  return {uscis, uscisPending};
}
export function parseChoices(html:string,month:string,source:string,verifiedAt:string) {
  return parseUscisGuidance(html,month,source,verifiedAt).choices;
}
