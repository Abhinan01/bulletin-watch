export type Group = 'family' | 'employment';
export type Kind = 'filing' | 'final';
export interface Chart { columns: string[]; rows: Record<string, string[]> }
export interface BulletinNote { category: string; text: string; column?: string }
export interface FilingChoice { chart: Kind; source: string; verifiedAt: string; overrides?: Record<string,Kind>; currentOrLaterFinal?: boolean }
export interface SourceVerification { source: string; verifiedAt: string }
export interface Edition { uscisPending?: Partial<Record<Group,SourceVerification>>; verifiedAt?: string; notes?: BulletinNote[]; uscis?: Partial<Record<Group,FilingChoice>>; month: string; source: string; family: Record<Kind, Chart>; employment: Record<Kind, Chart> }
export interface Publication { checkedAt: string; editions: Edition[] }
export const indexUrl = 'https://travel.state.gov/content/travel/en/legal/visa-law0/visa-bulletin.html';
export const uscisUrl = 'https://www.uscis.gov/visabulletininfo';
export const paths = {
  tracking: 'Just tracking the bulletin',
  adjustment: 'Adjustment of status with USCIS',
  consular: 'Consular processing through the National Visa Center'
};
export const groups = { family: 'Family-sponsored', employment: 'Employment-based' };
export const fallbackColumn = 'All Chargeability Areas Except Those Listed';
export const normalize = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

const familyNames: Record<string, string> = {
  F1: 'Unmarried adult children of U.S. citizens',
  F2A: 'Spouses and children under 21 of permanent residents',
  F2B: 'Unmarried adult children of permanent residents',
  F3: 'Married children of U.S. citizens',
  F4: 'Siblings of adult U.S. citizens'
};
const employmentNames: [RegExp, string, string][] = [
  [/^1st$/i, 'EB-1', 'Priority workers'],
  [/^2nd$/i, 'EB-2', 'Advanced degrees or exceptional ability'],
  [/^3rd$/i, 'EB-3', 'Skilled workers and professionals'],
  [/other workers/i, 'EB-3 Other Workers', 'Workers in jobs requiring less than two years of training'],
  [/^4th$/i, 'EB-4', 'Certain special immigrants'],
  [/religious workers/i, 'EB-4 Religious Workers', 'Certain religious workers'],
  [/unreserved/i, 'EB-5 Unreserved', 'Immigrant investors'],
  [/rural/i, 'EB-5 Rural', 'Investors in rural areas'],
  [/high unemployment/i, 'EB-5 High Unemployment', 'Investors in high-unemployment areas'],
  [/infrastructure/i, 'EB-5 Infrastructure', 'Infrastructure project investors']
];
export function category(label: string) {
  if (Object.hasOwn(familyNames,label)) return { id: label, name: familyNames[label] };
  const spec = employmentNames.find(([pattern]) => pattern.test(label));
  return spec ? { id: spec[1], name: spec[2] } : { id: label, name: 'See official row description' };
}
export function completeCategories(group: Group, ids: Set<string>) {
  return group === 'family'
    ? Object.keys(familyNames).every(id => ids.has(id))
    : employmentNames.every(([,id]) => ids.has(id));
}
export function categories(edition: Edition, group: Group) {
  const labels = new Set([...Object.keys(edition[group].final.rows), ...Object.keys(edition[group].filing.rows)]);
  return [...new Map([...labels].map(label => { const c = category(label); return [c.id, c]; })).values()];
}

const ISO = 'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW';
const names = new Intl.DisplayNames(['en'], { type: 'region' });
const overrides: Record<string, string> = { CN: 'China (mainland born)', HK: 'Hong Kong', MO: 'Macau' };
export const countries = new Map(ISO.split(' ').map(code => [code, overrides[code] ?? names.of(code)!]));
export const areaKey = (value: string) => normalize(value.replaceAll('&',' and '));
export function columnFor(columns: string[], area: string, manual: boolean) {
  if (manual) return columns.find(col => areaKey(col) === areaKey(area));
  const country = countries.get(area);
  if (!country) return;
  const key = areaKey(country);
  const match = columns.find(col => areaKey(col) === key) ??
    columns.find(col => col.split(/,|\band\b|&|\//i).some(part => areaKey(part) === key));
  return match ?? columns.find(col => normalize(col) === normalize(fallbackColumn));
}
export function readCell(chart: Chart, id: string, area: string, manual: boolean) {
  const label = Object.keys(chart.rows).find(label => category(label).id === id);
  const column = columnFor(chart.columns, area, manual);
  return { label, column, value: label && column ? chart.rows[label][chart.columns.indexOf(column)] : undefined };
}
const months = 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' ');
export function isoCutoff(raw: string) {
  const match = /^(\d{2})([A-Z]{3})(\d{2})$/.exec(raw);
  if (!match || !months.includes(match[2])) return;
  const year = Number(match[3]) >= 70 ? 1900 + Number(match[3]) : 2000 + Number(match[3]);
  const iso = [year, String(months.indexOf(match[2]) + 1).padStart(2, '0'), match[1]].join('-');
  const d = new Date(iso + 'T00:00:00Z');
  return Number.isFinite(d.getTime()) && d.toISOString().startsWith(iso) ? iso : undefined;
}
export function compareDate(raw: string | undefined, priority: string) {
  if (!priority || !raw) return '';
  if (raw === 'C') return 'Current for all priority dates.';
  if (raw === 'U') return 'Unavailable for all priority dates.';
  const cutoff = isoCutoff(raw);
  if (!cutoff) return '';
  return priority < cutoff ? 'Your date is earlier than this cutoff.' : 'Your date is on or after this cutoff.';
}
export function monthName(month: string) {
  return new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(month + '-01T12:00:00Z'));
}
export function currentMonth(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: '2-digit', timeZone: 'America/New_York' }).formatToParts(now);
  return parts.find(p => p.type === 'year')!.value + '-' + parts.find(p => p.type === 'month')!.value;
}
export function preferredEdition(editions: Edition[]) {
  const today = currentMonth();
  return editions.find(e => e.month === today) ?? editions.at(-1)!;
}
export function previousMonth(month:string) {
  const date=new Date(month+'-01T12:00:00Z');
  date.setUTCMonth(date.getUTCMonth()-1);
  return date.toISOString().slice(0,7);
}

export function checkTime(time: string) {
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York', timeZoneName: 'short' }).format(new Date(time));
}

export const chartNames = { filing:'Dates for Filing', final:'Final Action Dates' };
export const filingChartLabel = 'Your Filing Chart';
export interface Selection { pref_group: Group; category: string; area: string; manual: number; path: keyof typeof paths }
export function selectionFacts(e: Edition, s: Selection) {
  const chart = e[s.pref_group];
  const filing = readCell(chart.filing,s.category,s.area,!!s.manual);
  const final = readCell(chart.final,s.category,s.area,!!s.manual);
  const decision = s.path === 'adjustment' ? e.uscis?.[s.pref_group] : undefined;
  let kind = decision?.overrides?.[s.category] ?? decision?.chart;
  let exception = '';
  if (decision?.overrides?.[s.category]) exception = 'USCIS specifies ' + chartNames[kind!] + ' for ' + s.category + '.';
  // A status such as U has no date to compare. Only compare two dated cutoffs.
  const finalDate = final.value && isoCutoff(final.value);
  const filingDate = filing.value && isoCutoff(filing.value);
  const finalException = !!(decision?.currentOrLaterFinal && kind === 'filing' && filing.value &&
    (final.value === 'C' || (finalDate && filingDate && finalDate > filingDate)));
  if (finalException) {
    kind = 'final';
    exception = 'USCIS’s current or later Final Action Dates exception applies to this row.';
  }
  const notes = e.notes?.filter(n => n.category === s.category && (!n.column || n.column === final.column)).map(n => n.text);
  return {filing,final,kind,exception,finalException,notes,decision,cutoff:kind === 'final' ? final.value : kind === 'filing' ? filing.value : undefined};
}

export function fullDate(raw?:string) {
  if (raw==='C') return 'Current';
  if (raw==='U') return 'Unavailable';
  const iso=raw && isoCutoff(raw);
  return iso ? new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(iso)) : 'Not verified';
}

// Use the chart after applying any category or cutoff exception for this edition.
export function uscisGuide(month: string, category: string, facts: ReturnType<typeof selectionFacts>) {
  if (!facts.kind) return;
  const status = facts.cutoff === 'C' || facts.cutoff === 'U';
  const verified = status || !!(facts.cutoff && isoCutoff(facts.cutoff));
  const choice = 'For ' + category + ' in ' + month + ', USCIS ' +
    (facts.finalException ? 'also allows ' : 'uses ') + chartNames[facts.kind] + '.';
  const entry = !verified ? 'We could not verify your cutoff.'
    : (status ? 'Your entry is ' : 'Your cutoff is ') + fullDate(facts.cutoff) + '.';
  return { choice, entry, marked: verified ? facts.kind : undefined };
}

export function movement(before?:string,after?:string) {
  const from = before && isoCutoff(before), to = after && isoCutoff(after);
  if ((!from && before !== 'C' && before !== 'U') || (!to && after !== 'C' && after !== 'U')) return 'Comparison unavailable';
  if (before===after) return 'No change';
  if (after==='C') return 'Became current';
  if (after==='U') return 'Became unavailable';
  if (before==='U') return 'Became available with a cutoff';
  if (before==='C') return 'Changed from current to a cutoff';
  const days=(Date.parse(to!)-Date.parse(from!))/86400000;
  return 'Moved '+(days>0?'forward ':'back ')+Math.abs(days)+(Math.abs(days)===1?' day':' days');
}

// Validate snapshots at the browser and archive boundaries. A malformed response
// must never replace readable charts or supply an unofficial reference link.
export function usableEdition(e: Edition): boolean {
  const validTime = (value: string) => typeof value === 'string' && Number.isFinite(Date.parse(value));
  const validSource = (v: SourceVerification) => typeof v?.source === 'string' && v.source.startsWith('https://www.uscis.gov/') && validTime(v.verifiedAt);
  const kind = (value: Kind) => value === 'filing' || value === 'final';
  if (!e || typeof e.month !== 'string' || !/^\d{4}-(0[1-9]|1[012])$/.test(e.month) || typeof e.source !== 'string' || !e.source.startsWith('https://travel.state.gov/') ||
      (e.verifiedAt !== undefined && !validTime(e.verifiedAt))) return false;
  if (e.notes !== undefined && (!Array.isArray(e.notes) || !e.notes.every(n =>
      typeof n?.category === 'string' && typeof n.text === 'string' && (n.column === undefined || typeof n.column === 'string')))) return false;
  for (const group of ['family','employment'] as const) {
    const choice = e.uscis?.[group], pending = e.uscisPending?.[group];
    if (pending && !validSource(pending)) return false;
    if (choice && (!validSource(choice) || !kind(choice.chart) || !Object.values(choice.overrides ?? {}).every(kind) ||
        (choice.currentOrLaterFinal !== undefined && typeof choice.currentOrLaterFinal !== 'boolean'))) return false;
    for (const chart of [e[group]?.filing, e[group]?.final]) {
      if (!Array.isArray(chart?.columns) || !chart.columns.length || !chart.rows ||
          !chart.columns.every(col => typeof col === 'string' && col.trim())) return false;
      const columns = new Set(chart.columns.map(areaKey));
      if (columns.size !== chart.columns.length || !columns.has(normalize(fallbackColumn))) return false;
      const ids = new Set(Object.keys(chart.rows).map(label => category(label).id));
      const rows = Object.values(chart.rows);
      if (!completeCategories(group,ids) || ids.size !== rows.length ||
          !rows.every(row => Array.isArray(row) && row.length === chart.columns.length &&
          row.every(v => typeof v === 'string' && (v === 'C' || v === 'U' || isoCutoff(v))))) return false;
    }
  }
  return true;
}
