import seed from '../data/verified.json';
import { selectionFacts, categories, checkTime, columnFor, compareDate, countries, currentMonth, editionStatus, monthName, normalize, uscisUrl } from './bulletin';
import { fullDate, movement, uscisGuide } from './email';
import { previousMonth } from './publication-update';
import type { Edition, Group, Publication, Selection } from './bulletin';
import { TERMS_VERSION } from './terms';
import { enhanceChoices } from './choices';
import { priorityISO } from './priority-date';

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const select = (id: string) => el<HTMLSelectElement>(id);
const input = (id: string) => el<HTMLInputElement>(id);
type PublicBulletins = Publication & { priorEdition?: Edition; emailEnabled?: boolean };
let publication: PublicBulletins = seed;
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
const syncChoices = enhanceChoices();
const allCountries = [...countries.entries()].sort((a,b) => a[1].localeCompare(b[1]));
let choices: [string, string][] = [];
let highlighted = -1;
const terms = input('terms');
const row = el('row-preview');
const signupButton = el<HTMLButtonElement>('signup-button');
const currentTab = el<HTMLButtonElement>('current');
const upcomingTab = el<HTMLButtonElement>('upcoming');
const tabs = [currentTab, upcomingTab];
const badge = el('upcoming-badge');
const noticeKey = 'bulletin-watch-upcoming-shown';
let announcedMonth: string | undefined;
let signupInProgress = false;
let editionPicked = false;
let mailStatus = 'Checking email availability…';

function invalidateRow(message = 'Your selection changed. Select “Look up bulletin” to see the updated dates.') {
  if (row.hidden) return;
  row.hidden = true;
  el('reference').hidden = false;
  el('lookup-status').textContent = message;
}

function selection(): Selection {
  return { pref_group: group, category: categoryField.value, area: manual ? column.value : area,
    manual: Number(manual), path: select('path').value as Selection['path'] };
}

function columnLabel(filing?: string, final?: string) {
  return filing === final ? filing : 'Filing: ' + (filing ?? 'No match') + ' · Final action: ' + (final ?? 'No match');
}

function updateMailAvailability() {
  const archived = editionStatus(month) === 'Archived';
  signupButton.disabled = !emailEnabled || signupInProgress || archived;
  el('email-availability').textContent = archived ? 'Email signup will reopen when a current or upcoming bulletin is available.' : mailStatus;
}

function updateSelection() {
  invalidateRow();
  const s = selection();
  const charts = edition()[group];
  const columns = columnLabel(columnFor(charts.filing.columns, s.area, manual), columnFor(charts.final.columns, s.area, manual));
  country.setCustomValidity(!manual && !area ? 'Choose a country or area from the list.' : '');
  el('mapping').textContent = columns ? (manual ? 'Official column · ' : countries.get(area) + ' → ') + columns : 'Choose a country or official column to see your match.';
  updateMailAvailability();
}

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
  syncChoices();
  el('category-help').hidden = group !== 'family';
  updateSelection();
}

function renderRow() {
  const e = edition(), s = selection(), facts = selectionFacts(e, s);
  const priorMonth = previousMonth(month);
  const prior = publication.editions.find(b => b.month === priorMonth)
    ?? (publication.priorEdition?.month === priorMonth ? publication.priorEdition : undefined);
  const before = prior && selectionFacts(prior, s);
  const guide = uscisGuide(monthName(month), s.category, facts);
  const table = el('cutoffs');
  table.classList.toggle('compare', !!before);
  for (const cell of table.querySelectorAll<HTMLElement>('.prior, .movement')) cell.hidden = !before;
  el('prior-heading').textContent = monthName(priorMonth);
  el('selected-heading').textContent = monthName(month);
  for (const kind of ['filing', 'final'] as const) {
    const value = facts[kind].value;
    el(kind + '-marker').hidden = guide?.marked !== kind;
    el(kind).textContent = fullDate(value);
    el(kind).dataset.period = monthName(month);
    el(kind + '-compare').textContent = compareDate(value, priorityISO(input('priority').value));
    el(kind + '-prior').dataset.period = monthName(priorMonth);
    el(kind + '-prior').textContent = before ? fullDate(before[kind].value) : '';
    el(kind + '-movement').textContent = before ? movement(before[kind].value, value) : '';
  }
  const columns = columnLabel(facts.filing.column, facts.final.column);
  el('official-column').textContent = manual ? 'Manual chart column' : columns ?? 'No matching column';
  el('row-category').textContent = s.category;
  el('row-area').textContent = manual ? s.area : countries.get(s.area)!;
  el('preview-month').textContent = monthName(month);
  const path = s.path;
  const note = el('path-note');
  const details: string[] = [];
  if (path === 'adjustment') {
    if (guide && facts.decision) {
      const label = document.createElement('strong');
      label.textContent = guide.choice;
      const value = document.createElement('span');
      value.textContent = guide.entry;
      note.replaceChildren(label, value);
      if (facts.decision.verifiedAt !== e.verifiedAt) {
        details.push('USCIS chart verified ' + checkTime(facts.decision.verifiedAt) + '.');
      }
    } else {
      note.textContent = e.uscisPending?.[group]
        ? 'USCIS has not yet confirmed which chart applies for this month.'
        : 'We could not verify the USCIS chart choice.';
    }
  } else {
    note.textContent = path === 'consular'
      ? 'The State Department publishes both charts. Follow the instructions the National Visa Center sends you about submitting documents.'
      : 'The filing chart covers the document stage. The final action chart shows when a visa number may be available.';
  }
  if (facts.exception) details.push(facts.exception);
  details.push(...(facts.notes ?? ['Check the official bulletin for footnotes. We couldn’t verify them for this month.']));
  el('row-notes').replaceChildren(...details.map(text => {
    const p = document.createElement('p');
    p.textContent = text;
    return p;
  }));
  const pathSource = el<HTMLAnchorElement>('path-source');
  pathSource.href = path === 'adjustment' ? facts.decision?.source ?? e.uscisPending?.[group]?.source ?? uscisUrl : '/guide/';
  pathSource.textContent = path === 'adjustment' ? 'USCIS filing charts ↗' : 'Reading guide';
  if (path === 'adjustment') {
    pathSource.target = '_blank';
    pathSource.rel = 'noopener noreferrer';
  } else {
    pathSource.removeAttribute('target');
    pathSource.removeAttribute('rel');
  }
  el<HTMLAnchorElement>('row-source').href = e.source;
  el('lookup-status').textContent = '';
  el('reference').hidden = true;
  row.hidden = false;
  el('preview-title').focus({preventScroll:true});
  row.scrollIntoView({block:'nearest'});
}

// Announce a new edition once per browser, even if the visitor never opens it.
// Background loads should not consume the notice before the page is visible.
function showNewEdition() {
  const next = upcomingTab.dataset.month;
  if (!next || month === next) {
    badge.hidden = true;
    return;
  }
  if (announcedMonth === next || document.hidden) return;
  announcedMonth = next;
  try {
    badge.hidden = localStorage.getItem(noticeKey) === next;
    if (!badge.hidden) localStorage.setItem(noticeKey, next);
  } catch {
    // Without browser storage the notice can only be dismissed for this page.
    badge.hidden = false;
  }
}

function renderEdition() {
  const e = edition();
  const today = currentMonth();
  const current = publication.editions.find(b => b.month === today);
  const upcoming = publication.editions.find(b => previousMonth(b.month) === today);
  for (const tab of tabs) {
    const bulletin = tab === currentTab ? current : upcoming;
    const selected = bulletin?.month === month;
    tab.disabled = !bulletin;
    tab.dataset.month = bulletin?.month ?? '';
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    const placeholder = tab === upcomingTab ? 'Coming Soon' : 'Unavailable';
    el(tab.id + '-month').textContent = bulletin ? monthName(bulletin.month) : placeholder;
  }
  const archived = month < today;
  el('edition-panel').setAttribute('aria-labelledby', archived ? 'stale' : month === today ? 'current' : 'upcoming');
  showNewEdition();
  el<HTMLAnchorElement>('official').href = e.source;
  el('checked').textContent = checkTime(e.verifiedAt ?? publication.checkedAt);
  el<HTMLTimeElement>('checked').dateTime = e.verifiedAt ?? publication.checkedAt;
  el('stale').hidden = !archived && Date.now() - Date.parse(e.verifiedAt ?? publication.checkedAt) < 48 * 3600000;
  el('stale').textContent = 'Showing the last verified bulletin for ' + monthName(month) + '. Check the official source for newer information.';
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
  area = code; country.value = countries.get(code)!; closeList(); updateSelection();
}
country.addEventListener('focus', () => { country.select(); showList(area ? '' : country.value); });
country.addEventListener('click', () => { if (el('country-list').hidden) showList(area ? '' : country.value); });
country.addEventListener('input', () => {
  area = allCountries.find(([,name]) => normalize(name) === normalize(country.value))?.[0] ?? '';
  showList(country.value); updateSelection();
});
country.addEventListener('blur', closeList);
country.addEventListener('keydown', event => {
  if (event.key === 'Escape') { closeList(); return; }
  if (event.key === 'Enter' && !el('country-list').hidden) {
    event.preventDefault();
    const code = choices[highlighted]?.[0] ?? (area || (choices.length === 1 ? choices[0][0] : undefined));
    if (code) choose(code);
    else country.reportValidity();
    return;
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
  manual = !manual; closeList(); el('country-box').hidden = manual; el('column-box').hidden = !manual;
  el('country-help').hidden = manual;
  country.disabled = manual;
  el<HTMLLabelElement>('area-label').htmlFor = manual ? 'column-trigger' : 'country';
  el('area-label').textContent = manual ? 'Official chart column' : 'Country of chargeability';
  el('area-mode').textContent = manual ? 'Choose by country' : 'Choose chart column';
  updateSelection();
  (manual ? el('column-trigger') : country).focus();
});
function selectEdition(tab: HTMLButtonElement) {
  const value = tab.dataset.month;
  if (!value || value === month) return;
  editionPicked = true;
  month = value;
  renderEdition();
}
for (const tab of tabs) {
  tab.addEventListener('click', () => selectEdition(tab));
  tab.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const target = event.key === 'Home' ? currentTab : event.key === 'End' ? upcomingTab
      : tab === currentTab ? upcomingTab : currentTab;
    if (target.disabled) return;
    selectEdition(target);
    target.focus();
  });
}
document.addEventListener('visibilitychange', showNewEdition);
window.addEventListener('pageshow', event => {
  if (event.persisted) badge.hidden = true;
});
document.querySelectorAll<HTMLInputElement>('[name="group"]').forEach(radio => radio.addEventListener('change', () => { group = radio.value as Group; updateFields(); }));
for (const id of ['category','column','path']) el(id).addEventListener('change', updateSelection);
input('priority').addEventListener('input', () => invalidateRow());
terms.addEventListener('change', () => {
  if (!terms.checked) {
    invalidateRow('Agree to the terms before looking up your row again.');
  } else if (row.hidden) {
    el('lookup-status').textContent = '';
  }
});
el('lookup-form').addEventListener('submit', event => {
  event.preventDefault();
  if (terms.reportValidity() && country.reportValidity()) renderRow();
});
el('signup').addEventListener('submit', async event => {
  event.preventDefault();
  const email = input('email');
  if (signupButton.disabled || !terms.reportValidity() || !country.reportValidity() || !email.reportValidity()) return;
  const s = selection(), facts = selectionFacts(edition(), s);
  if (!facts.filing.value || !facts.final.value) {
    el('signup-status').textContent = 'Both chart entries must be verified for email alerts. Check your selection and the official bulletin.';
    return;
  }
  signupInProgress = true;
  signupButton.disabled = true;
  const requestedEmail = email.value;
  el('signup-status').textContent = 'Requesting confirmation…';
  try {
    const response = await fetch('/api/subscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      email: requestedEmail, month, group, category: s.category, area: s.area, manual, path: s.path, acceptedTermsVersion: TERMS_VERSION
    }) });
    if (response.status === 202) {
      el('signup-status').textContent = 'Check your inbox for a link to confirm or manage alerts. If it doesn’t arrive, check your spam or junk folder. Wait an hour before requesting another link.';
      if (email.value === requestedEmail) email.value = '';
    } else if (response.status === 400) {
      el('signup-status').textContent = 'Check your email address and selections. If the problem continues, refresh the page and review the latest terms.';
    } else el('signup-status').textContent = 'Email signup is unavailable right now. Please try again later.';
  } catch { el('signup-status').textContent = 'We couldn’t reach the email service. Please try again.'; }
  finally { signupInProgress = false; updateMailAvailability(); }
});
renderEdition();
el<HTMLButtonElement>('lookup-button').disabled = false;
fetch('/api/bulletins').then(async res => {
  if (!res.ok) throw Error('Offline');
  const latest: PublicBulletins = await res.json();
  emailEnabled = latest.emailEnabled === true;
  mailStatus = emailEnabled ? '' : 'Email signup is currently paused.';
  if (latest.editions.length && Date.parse(latest.checkedAt) >= Date.parse(publication.checkedAt) &&
      (JSON.stringify(latest.editions) !== JSON.stringify(publication.editions) || latest.priorEdition)) {
    invalidateRow('Updated bulletin data is available. Look up your row again.');
    const previous = month; publication = latest;
    month = editionPicked && latest.editions.some(e => e.month === previous) ? previous : preferredMonth();
    renderEdition();
  }
  updateMailAvailability();
}).catch(() => { mailStatus = 'We couldn’t load the latest update. Refresh the page to try again.'; updateMailAvailability(); });
