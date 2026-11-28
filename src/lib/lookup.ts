import seed from '../data/verified.json';
import { selectionFacts, chartNames, categories, checkTime, compareDate, countries, currentMonth, displayCutoff, editionStatus, monthName, normalize, readCell, uscisUrl } from './bulletin';
import type { Group, Publication } from './bulletin';

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const select = (id: string) => el<HTMLSelectElement>(id);
const input = (id: string) => el<HTMLInputElement>(id);
let publication: Publication = seed;
let emailEnabled = false;
function preferredMonth() {
  return publication.editions.find(b => b.month === currentMonth())?.month ?? publication.editions.at(-1)!.month;
}
let month = preferredMonth();
const edition = () => publication.editions.find(e => e.month === month)!;
let group: Group = 'family';
let area = 'NP';
let manual = false;
const categoryField = select('category'), country = input('country'), column = select('column');
const allCountries = [...countries.entries()].sort((a,b) => a[1].localeCompare(b[1]));
let choices: [string, string][] = [];
let highlighted = -1;

function setOptions(field: HTMLSelectElement, options: [string, string][]) {
  const old = field.value;
  field.replaceChildren(...options.map(([value, label]) => new Option(label, value)));
  if (options.some(([value]) => value === old)) field.value = old;
}
function updateFields() {
  const e = edition();
  setOptions(categoryField, categories(e, group).map(c => [c.id, c.id + ' — ' + c.name]));
  const cols = new Set([...e[group].filing.columns, ...e[group].final.columns]);
  setOptions(column, [...cols].map(c => [c,c]));
  const family = group === 'family';
  el('category-help').textContent = family ? 'Family preference F1 is a green card category. F-1 student status is a separate classification.' : 'Other Workers and each EB-5 investment category have their own chart rows.';
  renderRow();
}
function renderRow() {
  const e = edition(), id = categoryField.value;
  const value = manual ? column.value : area;
  const name = manual ? column.value : countries.get(area) ?? 'Choose a country or area';
  const values = (['filing', 'final'] as const).map(kind => {
    const cell = readCell(e[group][kind], id, value, manual);
    el(kind).textContent = !value ? '—' : displayCutoff(cell.value);
    el(kind + '-compare').textContent = compareDate(cell.value, input('priority').value);
    return cell;
  });
  const [filing, final] = values;
  const columns = filing.column === final.column ? filing.column : 'Filing: ' + (filing.column ?? 'No match') + ' · Final action: ' + (final.column ?? 'No match');
  el('mapping').textContent = columns ? (manual ? 'Official column · ' : name + ' → ') + columns : 'Choose a country or official column to see your match.';
  el('official-column').textContent = 'Official column · ' + (columns ?? 'Awaiting selection');
  el('summary').textContent = id + ' · ' + name;
  el('preview-month').textContent = monthName(month, true);
  const path = select('path').value;
  const facts=selectionFacts(e,{pref_group:group,category:id,area:value,manual:Number(manual),path:path as 'adjustment'|'consular'|'tracking'});
  const details:string[]=[];
  if(path==='adjustment') details.push(facts.kind ? 'USCIS filing chart for '+monthName(month)+' · '+chartNames[facts.kind]+' · Your category cutoff: '+displayCutoff(facts.cutoff)+'. Verified '+checkTime(facts.decision!.verifiedAt)+'.' : 'USCIS filing chart for '+monthName(month)+': unverified.');
  if(facts.exception) details.push(facts.exception);
  details.push(...(facts.notes ?? ['Row footnotes have not been verified for this edition.']));
  el('path-note').textContent=details.join(' ');
  const pathSource = el<HTMLAnchorElement>('path-source');
  pathSource.href = path === 'adjustment' ? facts.decision?.source ?? uscisUrl : '/guide/';
  pathSource.textContent = path === 'adjustment' ? 'USCIS filing charts ↗' : 'Reading guide';
  el<HTMLAnchorElement>('row-source').href = e.source;
  el<HTMLButtonElement>('signup-button').disabled = !emailEnabled || !filing.value || !final.value || editionStatus(month) === 'Archived';
}
function renderEdition() {
  const e = edition();
  el('edition-switch').replaceChildren(...publication.editions.map(b => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = editionStatus(b.month) + ' / ' + monthName(b.month, true);
    btn.dataset.month = b.month;
    btn.setAttribute('aria-pressed', String(b.month === month));
    return btn;
  }));
  el('edition-kicker').textContent = editionStatus(month) + ' visa bulletin';
  el('edition-title').textContent = monthName(month);
  el<HTMLAnchorElement>('official').href = e.source;
  el('checked').textContent = checkTime(e.verifiedAt ?? publication.checkedAt);
  el<HTMLTimeElement>('checked').dateTime = e.verifiedAt ?? publication.checkedAt;
  el('stale').hidden = editionStatus(month) !== 'Archived' && Date.now() - Date.parse(e.verifiedAt ?? publication.checkedAt) < 48 * 3600000;
  updateFields();
}
function closeList() {
  el('country-list').hidden = true;
  country.setAttribute('aria-expanded', 'false');
  country.removeAttribute('aria-activedescendant');
  highlighted = -1;
}
function showList(query: string) {
  const q = normalize(query);
  choices = allCountries.filter(([code, name]) => normalize(name).includes(q) || code.toLowerCase() === q);
  if (q) choices.sort(([,a],[,b]) => Number(normalize(b).startsWith(q)) - Number(normalize(a).startsWith(q)));
  const list = el('country-list');
  list.replaceChildren(...choices.map(([code, name]) => {
    const li = document.createElement('li');
    li.id = 'area-' + code; li.dataset.code = code; li.textContent = name;
    li.setAttribute('role','option'); li.setAttribute('aria-selected', String(code === area));
    return li;
  }));
  if (!choices.length) {
    const li = document.createElement('li'); li.textContent = 'No matching country or area'; li.setAttribute('role', 'presentation'); list.append(li);
  }
  list.hidden = false;
  country.setAttribute('aria-expanded','true');
  country.removeAttribute('aria-activedescendant');
  highlighted = -1;
}
function choose(code: string) {
  area = code; country.value = countries.get(code)!; closeList(); renderRow();
}
country.addEventListener('focus', () => { country.select(); showList(area ? '' : country.value); });
country.addEventListener('click', () => { if (el('country-list').hidden) showList(area ? '' : country.value); });
country.addEventListener('input', () => {
  area = allCountries.find(([,name]) => normalize(name) === normalize(country.value))?.[0] ?? '';
  showList(country.value); renderRow();
});
country.addEventListener('blur', closeList);
country.addEventListener('keydown', event => {
  if (event.key === 'Escape') { closeList(); return; }
  if (event.key === 'Enter' && !el('country-list').hidden && choices.length) {
    event.preventDefault(); choose(choices[Math.max(0, highlighted)][0]); return;
  }
  if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
  event.preventDefault();
  if (el('country-list').hidden) showList(area ? '' : country.value);
  if (!choices.length) return;
  highlighted = Math.min(choices.length - 1, Math.max(0, highlighted + (event.key === 'ArrowDown' ? 1 : -1)));
  const item = el('area-' + choices[highlighted][0]);
  el('country-list').querySelector('.highlight')?.classList.remove('highlight');
  item.classList.add('highlight'); country.setAttribute('aria-activedescendant', item.id); item.scrollIntoView({ block: 'nearest' });
});
el('country-list').addEventListener('pointerdown', event => { event.preventDefault(); });
el('country-list').addEventListener('click', event => { const code = (event.target as HTMLElement).dataset.code; if (code) choose(code); });
el('area-mode').addEventListener('click', () => {
  manual = !manual; closeList(); el('country-box').hidden = manual; column.hidden = !manual;
  el<HTMLLabelElement>('area-label').htmlFor = manual ? 'column' : 'country';
  el('area-label').textContent = manual ? 'Official chart column' : 'Country of chargeability';
  el('area-mode').textContent = manual ? 'Choose by country' : 'Choose chart column';
  (manual ? column : country).focus(); renderRow();
});
el('edition-switch').addEventListener('click', event => {
  const picked = (event.target as HTMLElement).closest('button')?.dataset.month;
  if (picked) { month = picked; renderEdition(); el('edition-switch').querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus(); }
});
document.querySelectorAll<HTMLInputElement>('[name="group"]').forEach(radio => radio.addEventListener('change', () => { group = radio.value as Group; updateFields(); }));
for (const id of ['category','column','path']) el(id).addEventListener('change', renderRow);
input('priority').addEventListener('input', renderRow);
el('signup').addEventListener('submit', async event => {
  event.preventDefault();
  const button = el<HTMLButtonElement>('signup-button');
  if (button.disabled) return;
  button.disabled = true;
  el('signup-status').textContent = 'Requesting confirmation…';
  try {
    const response = await fetch('/api/subscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      email: input('email').value, month, group, category: categoryField.value, area: manual ? column.value : area, manual, path: select('path').value
    }) });
    if (response.status === 202) {
      el('signup-status').textContent = 'Check your inbox for a confirmation link. If you already follow this row, your alerts will continue.';
      input('email').value = '';
    } else el('signup-status').textContent = response.status === 429 ? 'The free email queue is full. Please try again later.' : 'Email signup is unavailable right now. Please try again later.';
  } catch { el('signup-status').textContent = 'Could not reach the email service. Please try again.'; }
  finally { renderRow(); }
});
renderEdition();
fetch('/api/bulletins').then(async res => {
  if (!res.ok) throw Error('Offline');
  const latest: Publication & { emailEnabled?: boolean } = await res.json();
  emailEnabled = latest.emailEnabled === true;
  el('email-availability').textContent = emailEnabled ? '' : 'Email alerts are waiting for sender setup. The bulletin lookup is available.';
  renderRow();
  if (latest.checkedAt > publication.checkedAt && latest.editions.length) {
    const previous = month; publication = latest;
    month = latest.editions.some(e => e.month === previous) ? previous : preferredMonth();
    renderEdition();
  }
}).catch(() => { el('email-availability').textContent = 'Offline lookup. Reconnect to request email alerts.'; });
