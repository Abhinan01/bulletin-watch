import seed from '../data/verified.json';
import { selectionFacts, chartNames, categories, checkTime, columnFor, compareDate, countries, currentMonth, displayCutoff, editionStatus, monthName, normalize, uscisUrl } from './bulletin';
import type { Group, Publication, Selection } from './bulletin';
import { TERMS_VERSION } from './terms';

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
const terms = input('terms');
const row = el('row-preview');
const signupButton = el<HTMLButtonElement>('signup-button');
let signupInProgress = false;
let editionPicked = false;
let mailStatus = 'Checking email availability…';

function invalidateRow(message = 'Your selection changed. Look up the bulletin again to see this row.') {
  if (row.hidden) return;
  row.hidden = true;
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
  el('email-availability').textContent = archived ? 'Choose a current or upcoming edition to request alerts.' : mailStatus;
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
  const family = group === 'family';
  el('category-help').textContent = family ? 'Family preference F1 is a green card category. F-1 student status is a separate classification.' : 'Other Workers and each EB-5 investment category have their own chart rows.';
  updateSelection();
}
function renderRow() {
  const e = edition(), s = selection(), facts = selectionFacts(e, s);
  for (const kind of ['filing', 'final'] as const) {
    const cell = facts[kind];
    el(kind).textContent = displayCutoff(cell.value);
    el(kind + '-compare').textContent = compareDate(cell.value, input('priority').value);
  }
  const columns = columnLabel(facts.filing.column, facts.final.column);
  el('official-column').textContent = 'Official column · ' + (columns ?? 'No matching column');
  el('summary').textContent = s.category + ' · ' + (manual ? s.area : countries.get(s.area));
  el('preview-month').textContent = monthName(month, true);
  const path = s.path;
  const details: string[] = [];
  if (path === 'adjustment') {
    if (facts.kind && facts.decision) {
      details.push('USCIS filing chart for ' + monthName(month) + ' · ' + chartNames[facts.kind] +
        ' · Your category cutoff: ' + displayCutoff(facts.cutoff) + '. Verified ' + checkTime(facts.decision.verifiedAt) + '.');
    } else {
      details.push(e.uscisPending?.[group]
        ? 'USCIS has not yet confirmed which chart applies for this month.'
        : 'We could not verify the USCIS chart choice.');
    }
  }
  if(facts.exception) details.push(facts.exception);
  details.push(...(facts.notes ?? ['Row footnotes have not been verified for this edition.']));
  el('path-note').textContent=details.join(' ');
  const pathSource = el<HTMLAnchorElement>('path-source');
  pathSource.href = path === 'adjustment' ? facts.decision?.source ?? e.uscisPending?.[group]?.source ?? uscisUrl : '/guide/';
  pathSource.textContent = path === 'adjustment' ? 'USCIS filing charts ↗' : 'Reading guide';
  if (path === 'adjustment') {
    pathSource.target = '_blank';
    pathSource.rel = 'noopener';
  } else {
    pathSource.removeAttribute('target');
    pathSource.removeAttribute('rel');
  }
  el<HTMLAnchorElement>('row-source').href = e.source;
  el('lookup-status').textContent = '';
  row.hidden = false;
  el('preview-title').focus();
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
  manual = !manual; closeList(); el('country-box').hidden = manual; column.hidden = !manual;
  country.disabled = manual;
  el<HTMLLabelElement>('area-label').htmlFor = manual ? 'column' : 'country';
  el('area-label').textContent = manual ? 'Official chart column' : 'Country of chargeability';
  el('area-mode').textContent = manual ? 'Choose by country' : 'Choose chart column';
  updateSelection();
  (manual ? column : country).focus();
});
el('edition-switch').addEventListener('click', event => {
  const picked = (event.target as HTMLElement).closest('button')?.dataset.month;
  if (!picked) return;
  editionPicked = true;
  if (picked === month) return;
  month = picked;
  renderEdition();
  el('edition-switch').querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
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
      el('signup-status').textContent = 'If this request can be processed, check your inbox for a confirmation or management link. If you don’t see it, check your spam or junk folder. Wait an hour before requesting another.';
      if (email.value === requestedEmail) email.value = '';
    } else if (response.status === 400) {
      el('signup-status').textContent = 'Check your email address and selection. If you still cannot sign up, refresh the page and review the latest terms.';
    } else el('signup-status').textContent = 'Email signup is unavailable right now. Please try again later.';
  } catch { el('signup-status').textContent = 'Could not reach the email service. Please try again.'; }
  finally { signupInProgress = false; updateMailAvailability(); }
});
renderEdition();
el<HTMLButtonElement>('lookup-button').disabled = false;
fetch('/api/bulletins').then(async res => {
  if (!res.ok) throw Error('Offline');
  const latest: Publication & { emailEnabled?: boolean } = await res.json();
  emailEnabled = latest.emailEnabled === true;
  mailStatus = emailEnabled ? '' : 'Email signup is currently paused.';
  if (latest.editions.length && Date.parse(latest.checkedAt) >= Date.parse(publication.checkedAt) &&
      JSON.stringify(latest.editions) !== JSON.stringify(publication.editions)) {
    invalidateRow('Updated bulletin data is available. Look up your row again.');
    const previous = month; publication = latest;
    month = editionPicked && latest.editions.some(e => e.month === previous) ? previous : preferredMonth();
    renderEdition();
  }
  updateMailAvailability();
}).catch(() => { mailStatus = 'Offline lookup. Reconnect to request email alerts.'; updateMailAvailability(); });
