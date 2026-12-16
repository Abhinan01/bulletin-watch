import seed from '../data/verified.json';
import {
  categories, checkTime, columnFor, compareDate, countries, currentMonth, fullDate, usableEdition,
  areaKey, monthName, movement, paths, preferredEdition, previousMonth, selectionFacts, uscisGuide, uscisUrl,
  type Edition, type Group, type Publication, type Selection
} from './bulletin';
import { TERMS_VERSION } from './terms';
import { enhanceChoices, setOptions } from './choices';
import { priorityISO } from './priority-date';
import { normalizeEmail } from './email-address';

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const select = (id: string) => el<HTMLSelectElement>(id);
const input = (id: string) => el<HTMLInputElement>(id);
type PublicBulletins = Publication & { priorEdition?: Edition; emailEnabled?: boolean };
let publication: PublicBulletins = seed;
let emailEnabled = false;
let month = preferredEdition(publication.editions).month;
const edition = () => publication.editions.find(e => e.month === month)!;
let group: Group = 'family';
let area = '';
let manual = false;
const categoryField = select('category'), country = input('country'), column = select('column');
const pathField = select('path');
setOptions(pathField, Object.entries(paths));
const syncChoices = enhanceChoices();
const allCountries = [...countries.entries()].sort((a,b) => a[1].localeCompare(b[1]));
const searchKeys = new Map(allCountries.map(([code,name]) => [code, areaKey(name)]));
let choices: [string, string][] = [];
let highlighted = -1;
const terms = input('terms');
const row = el('row-preview');
const priority = input('priority');
const email = input('email');
const signupButton = el<HTMLButtonElement>('signup-button');
const currentTab = el<HTMLButtonElement>('current');
const upcomingTab = el<HTMLButtonElement>('upcoming');
const tabs = [currentTab, upcomingTab];
const badge = el('upcoming-badge');
const noticeKey = 'bulletin-watch-upcoming-shown';
let announcedMonth: string | undefined;
let signupInProgress = false;
let selectionChecked = false;
let emailChecked = false;
let temporaryDomain: typeof import('./disposable').temporaryDomain | undefined;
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
    manual: Number(manual), path: pathField.value as Selection['path'] };
}

function columnLabel(filing?: string, final?: string) {
  return filing === final ? filing : 'Filing: ' + (filing ?? 'No match') + ' · Final action: ' + (final ?? 'No match');
}

function updateMailAvailability() {
  const archived = month < currentMonth();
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
  if (selectionChecked) checkSelection();
  updateMailAvailability();
}

function updateFields() {
  const e = edition();
  setOptions(categoryField, categories(e, group).map(c => [c.id, c.id + ' — ' + c.name]));
  const cols = new Set([...e[group].filing.columns, ...e[group].final.columns]);
  const previousColumn = column.value;
  setOptions(column, [...cols].map(c => [c,c]));
  if (manual) column.value = columnFor([...cols], previousColumn, true) ?? '';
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
  const selectedLabel = monthName(month), priorLabel = monthName(priorMonth);
  const guide = uscisGuide(selectedLabel, s.category, facts);
  const table = el('cutoffs');
  table.classList.toggle('compare', !!before);
  for (const cell of table.querySelectorAll<HTMLElement>('.prior, .movement')) cell.hidden = !before;
  el('prior-heading').textContent = priorLabel;
  el('selected-heading').textContent = selectedLabel;
  for (const kind of ['filing', 'final'] as const) {
    const value = facts[kind].value;
    el(kind + '-marker').hidden = guide?.marked !== kind;
    el(kind).textContent = fullDate(value);
    el(kind).dataset.period = selectedLabel;
    el(kind + '-compare').textContent = compareDate(value, priorityISO(priority.value));
    el(kind + '-prior').dataset.period = priorLabel;
    el(kind + '-prior').textContent = before ? fullDate(before[kind].value) : '';
    el(kind + '-movement').textContent = before ? movement(before[kind].value, value) : '';
  }
  const columns = columnLabel(facts.filing.column, facts.final.column);
  el('official-column').textContent = manual ? 'Manual chart column' : columns ?? 'No matching column';
  el('row-category').textContent = s.category;
  el('row-area').textContent = manual ? s.area : countries.get(s.area)!;
  el('preview-month').textContent = selectedLabel;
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
  const q = areaKey(query);
  choices = allCountries.filter(([code]) => searchKeys.get(code)!.includes(q) || code.toLowerCase() === q);
  if (q) choices.sort(([a],[b]) => Number(searchKeys.get(b)!.startsWith(q)) - Number(searchKeys.get(a)!.startsWith(q)));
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
  area = code;
  country.value = countries.get(code)!;
  setError(country, 'area-error', '');
  closeList();
  updateSelection();
}
country.addEventListener('focus', () => { country.select(); showList(area ? '' : country.value); });
country.addEventListener('click', () => { if (el('country-list').hidden) showList(area ? '' : country.value); });
country.addEventListener('input', () => {
  const key = areaKey(country.value);
  area = allCountries.find(([code]) => searchKeys.get(code) === key)?.[0] ?? '';
  if (area && !selectionChecked) setError(country, 'area-error', '');
  showList(country.value); updateSelection();
});
country.addEventListener('blur', closeList);
country.addEventListener('keydown', event => {
  if (event.key === 'Escape') { closeList(); return; }
  if (event.key === 'Enter' && !el('country-list').hidden) {
    event.preventDefault();
    const code = choices[highlighted]?.[0] ?? (area || (choices.length === 1 ? choices[0][0] : undefined));
    if (code) choose(code);
    else setError(country, 'area-error', 'Choose a country or area from the list.');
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
  (manual ? el('column-trigger') : country).removeAttribute('aria-invalid');
  el('area-error').textContent = '';
  manual = !manual; closeList(); el('country-box').hidden = manual; el('column-box').hidden = !manual;
  if (manual) {
    const charts = edition()[group];
    const filing = columnFor(charts.filing.columns, area, false);
    const final = columnFor(charts.final.columns, area, false);
    column.value = filing && filing === final ? filing : '';
    syncChoices();
  }
  el('country-help').hidden = manual;
  country.disabled = manual;
  el<HTMLLabelElement>('area-label').htmlFor = manual ? 'column-trigger' : 'country';
  el('area-name').textContent = manual ? 'Official chart column' : 'Country of chargeability';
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
function setError(control: HTMLElement, id: string, message: string) {
  if (message) control.setAttribute('aria-invalid', 'true');
  else control.removeAttribute('aria-invalid');
  if (el(id).textContent !== message) el(id).textContent = message;
}
function checkSelection() {
  setError(el('category-trigger'), 'category-error', categoryField.value ? '' : 'Choose a visa category.');
  if (manual) setError(el('column-trigger'), 'area-error', column.value ? '' : 'Choose an official chart column.');
  else setError(country, 'area-error', area ? '' : 'Choose a country or area from the list.');
  setError(el('path-trigger'), 'path-error', pathField.value ? '' : 'Choose a processing path.');
  setError(priority, 'priority-error', priority.value.trim() && !priorityISO(priority.value)
    ? 'Enter a valid date in MM/DD/YYYY format or leave it blank.' : '');
  setError(terms, 'terms-error', terms.checked ? '' : 'Agree to the Terms of Service to continue.');
}
function emailError() {
  if (!email.value.trim()) return 'Enter your email address.';
  const address = normalizeEmail(email.value);
  if (!address || !email.validity.valid) return 'Enter a valid email address.';
  if (temporaryDomain?.(address.split('@')[1])) return 'Temporary email addresses aren’t supported. Use your regular email address.';
  return '';
}
function validate(signup: boolean) {
  selectionChecked = true;
  emailChecked = signup;
  checkSelection();
  setError(email, 'email-error', signup ? emailError() : '');
  const first = document.querySelector<HTMLElement>('#lookup-form [aria-invalid=true], #signup [aria-invalid=true]');
  if (!first) return true;
  first.focus();
  // Focusing country search normally opens the menu over the error messages.
  if (first === country) closeList();
  return false;
}
document.querySelectorAll<HTMLInputElement>('[name="group"]').forEach(radio => radio.addEventListener('change', () => {
  group = radio.value as Group;
  updateFields();
}));
for (const field of [categoryField, column, pathField]) field.addEventListener('change', updateSelection);
priority.addEventListener('input', () => { if (selectionChecked) checkSelection(); invalidateRow(); });
email.addEventListener('input', () => {
  if (emailChecked) setError(email, 'email-error', emailError());
  if (!signupInProgress) el('signup-status').textContent = '';
});
terms.addEventListener('change', () => {
  if (selectionChecked) checkSelection();
  if (!terms.checked) {
    invalidateRow('Agree to the terms before looking up your row again.');
  } else {
    if (row.hidden) el('lookup-status').textContent = '';
  }
});
el('lookup-form').addEventListener('submit', event => {
  event.preventDefault();
  if (validate(false)) renderRow();
});
el('signup').addEventListener('submit', async event => {
  event.preventDefault();
  if (signupButton.disabled) return;
  el('signup-status').textContent = '';
  const valid = validate(true);
  const requestedEmail = email.value;
  if (!normalizeEmail(requestedEmail)) return;
  const requestedMonth = month;
  const s = selection();
  signupInProgress = true;
  updateMailAvailability();
  try {
    // Keep the domain list out of the initial lookup bundle. The Worker also
    // enforces the policy if this optional browser-side download fails.
    if (!temporaryDomain) {
      temporaryDomain = await import('./disposable').then(module => module.temporaryDomain).catch(() => undefined);
    }
    if (!emailChecked || email.value !== requestedEmail) return;
    if (!valid) {
      setError(email, 'email-error', emailError());
      return;
    }
    if (month !== requestedMonth || JSON.stringify(selection()) !== JSON.stringify(s)) {
      el('signup-status').textContent = 'Your selection changed. Review it and request alerts again.';
      return;
    }
    if (!emailEnabled || month < currentMonth() || !validate(true)) return;
    const facts = selectionFacts(edition(), s);
    if (!facts.filing.value || !facts.final.value) {
      el('signup-status').textContent = 'Both chart entries must be verified for email alerts. Check your selection and the official bulletin.';
      return;
    }
    el('signup-status').textContent = 'Requesting confirmation…';
    const response = await fetch('/api/subscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      email: requestedEmail, month, group, category: s.category, area: s.area, manual, path: s.path, acceptedTermsVersion: TERMS_VERSION
    }) });
    if (email.value !== requestedEmail || !emailChecked) {
      el('signup-status').textContent = '';
    } else if (response.status === 202) {
      el('signup-status').textContent = 'Check your inbox for a link to confirm or manage alerts. If it doesn’t arrive, check your spam or junk folder. Wait an hour before requesting another link.';
      emailChecked = false;
      email.value = '';
    } else if (response.status === 422) {
      el('signup-status').textContent = '';
      setError(email, 'email-error', 'Check the domain after @ or use a different, non-temporary email address.');
      email.focus();
    } else if (response.status === 400) {
      el('signup-status').textContent = 'Check your email address and selections. If the problem continues, refresh the page and review the latest terms.';
    } else el('signup-status').textContent = 'Email signup is unavailable right now. Please try again later.';
  } catch { el('signup-status').textContent = 'We couldn’t reach the email service. Please try again.'; }
  finally { signupInProgress = false; updateMailAvailability(); }
});
async function loadBulletins() {
  try {
    const res = await fetch('/api/bulletins');
    if (!res.ok) throw Error('Offline');
    const latest: PublicBulletins = await res.json();
    if (!(Date.parse(latest.checkedAt) >= Date.parse(publication.checkedAt)) || !latest.editions.length ||
        !latest.editions.every(usableEdition) || (latest.priorEdition && !usableEdition(latest.priorEdition))) throw Error('Invalid bulletin data');
    if (JSON.stringify(latest.editions) !== JSON.stringify(publication.editions) || latest.priorEdition) {
      invalidateRow('Updated bulletin data is available. Look up your row again.');
      const previous = month; publication = latest;
      month = editionPicked && latest.editions.some(e => e.month === previous) ? previous : preferredEdition(publication.editions).month;
      renderEdition();
    }
    emailEnabled = latest.emailEnabled === true;
    mailStatus = emailEnabled ? '' : 'Email signup is currently paused.';
  } catch {
    emailEnabled = false;
    mailStatus = 'We couldn’t load the latest update. Refresh the page to try again.';
  }
  updateMailAvailability();
}

let calendarMonth = currentMonth();
function checkRollover() {
  const today = currentMonth();
  if (today === calendarMonth) return;
  calendarMonth = today;
  editionPicked = false;
  month = preferredEdition(publication.editions).month;
  invalidateRow('A new month has started. Look up your row again.');
  renderEdition();
  void loadBulletins();
}
// Eastern midnight always falls on a whole UTC hour, including daylight time.
function nextHour() {
  const hour = 3600000;
  setTimeout(() => { checkRollover(); nextHour(); }, hour - Date.now() % hour);
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { checkRollover(); showNewEdition(); }
});
window.addEventListener('pageshow', event => {
  if (event.persisted) { badge.hidden = true; checkRollover(); }
});
renderEdition();
el<HTMLButtonElement>('lookup-button').disabled = false;
void loadBulletins();
nextHour();
