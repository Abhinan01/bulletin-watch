import { category, currentMonth, fallbackColumn, indexUrl, isoCutoff, monthName, normalize } from '../src/lib/bulletin.ts';
import type { Chart, Edition, Group, Kind, Publication } from '../src/lib/bulletin.ts';

function plain(html: string) {
  return html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(?:br\b[^>]*|\/p|\/div)>/gi, ' ')
    .replace(/<[^>]*>/g, '').replace(/&nbsp;|&#160;|&#xa0;/gi, ' ').replace(/&amp;/g, '&')
    .replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').replace(/([A-Za-z])-\s+(?=[A-Za-z])/g, '$1-').trim();
}
export function discover(html: string, now: Date) {
  const current = currentMonth(now);
  const next = new Date(current + '-01T12:00:00Z');
  next.setUTCMonth(next.getUTCMonth() + 1);
  const months = [current, next.toISOString().slice(0,7)];
  const links = [...html.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>/gi)].map(m => new URL(m[1], indexUrl));
  return months.flatMap((month, i) => {
    const slug = monthName(month).toLowerCase().replace(' ', '-');
    const match = links.find(url => url.origin === 'https://travel.state.gov' && url.pathname.startsWith('/content/travel/en/legal/visa-law0/visa-bulletin/') && url.pathname.endsWith('/visa-bulletin-for-' + slug + '.html'));
    if (!match && i === 0) throw Error('Current bulletin absent from official index');
    return match ? [{ month, source: match.origin + match.pathname }] : [];
  });
}
export function parseEdition(html: string, month: string, source: string): Edition {
  const title = [...html.matchAll(/<(?:h1|title)\b[^>]*>([\s\S]*?)<\/(?:h1|title)>/gi)].map(m => plain(m[1]).toLowerCase());
  if (!title.some(t => t.includes('visa bulletin for ' + monthName(month).toLowerCase()))) throw Error('Bulletin month mismatch');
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
    if (!columns.every(Boolean) || !columns.some(c => normalize(c) === normalize(fallbackColumn)) || new Set(columns.map(normalize)).size !== columns.length) throw Error('Unrecognized chart columns');
    const rows: Record<string, string[]> = Object.create(null);
    const seen = new Set<string>();
    for (const [label,...values] of body) {
      const id = category(label ?? '').id;
      if (!id || seen.has(id) || values.length !== columns.length || values.some(v => v !== 'C' && v !== 'U' && !isoCutoff(v))) throw Error('Invalid cutoff row');
      seen.add(id); rows[label] = values;
    }
    const required = group === 'family' ? ['F1','F2A','F2B','F3','F4'] : ['EB-1','EB-2','EB-3','EB-3 Other Workers','EB-4','EB-4 Religious Workers','EB-5 Unreserved','EB-5 Rural','EB-5 High Unemployment','EB-5 Infrastructure'];
    if (!required.every(id => seen.has(id))) throw Error('Incomplete preference table');
    parsed[group][kind] = { columns, rows };
  }
  if (![parsed.family, parsed.employment].every(g => g.filing && g.final)) throw Error('Incomplete bulletin');
  return { month, source, ...parsed };
}
async function officialHtml(url: string) {
  const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15000), headers: { Accept: 'text/html' } });
  if (!response.ok || !response.headers.get('Content-Type')?.includes('text/html')) throw Error('Official source returned ' + response.status + ' for ' + url.split('/').at(-1));
  return response.text();
}
export async function fetchPublication(): Promise<Publication> {
  const refs = discover(await officialHtml(indexUrl), new Date());
  const editions = await Promise.all(refs.map(async r => parseEdition(await officialHtml(r.source), r.month, r.source)));
  return { checkedAt: new Date().toISOString(), editions };
}
