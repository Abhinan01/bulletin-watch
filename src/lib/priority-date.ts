// Use UTC for calendar arithmetic so changing the clock cannot move a date.
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (date: Date) => date.toISOString().slice(0, 10);
function date(year: number, month: number, day: number) {
  const result = new Date(0);
  result.setUTCFullYear(year, month, day);
  return result;
}

// Eight digits also work with phone keyboards that omit the slash key.
export function priorityISO(value: string): string {
  const text = value.trim();
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text) ?? /^(\d{2})(\d{2})(\d{4})$/.exec(text);
  const raw = us ? us[3] + '-' + pad(+us[1]) + '-' + pad(+us[2]) : text;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || raw.startsWith('0000')) return '';
  const parsed = new Date(raw + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && iso(parsed) === raw ? raw : '';
}

function display(value: string) {
  return value.slice(5, 7) + '/' + value.slice(8) + '/' + value.slice(0, 4);
}

function today() {
  const now = new Date();
  return date(now.getFullYear(), now.getMonth(), now.getDate());
}

// Clamp the day when moving from a longer month to a shorter one.
export function shiftMonth(from: Date, delta: number) {
  const year = from.getUTCFullYear(), month = from.getUTCMonth() + delta;
  const end = date(year, month + 1, 0).getUTCDate();
  return date(year, month, Math.min(from.getUTCDate(), end));
}

const monthLabel = new Intl.DateTimeFormat('en-US', {month: 'long', timeZone: 'UTC'});
const dateLabel = new Intl.DateTimeFormat('en-US', {dateStyle: 'long', timeZone: 'UTC'});
const validYear = (d: Date) => d.getUTCFullYear() > 0 && d.getUTCFullYear() < 10000;

export function setupPriorityDate() {
  const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById('priority-' + id) as T;
  const input = document.querySelector<HTMLInputElement>('#priority')!;
  const field = input.parentElement!;
  const trigger = get('trigger'), calendar = get('calendar');
  const back = get<HTMLButtonElement>('back'), forward = get<HTMLButtonElement>('forward');
  const period = get('period'), periods = get('periods');
  const days = get<HTMLTableElement>('days'), months = get<HTMLTableElement>('months'), years = get<HTMLTableElement>('years');
  let cursor = today();

  function close(restore = false) {
    calendar.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    if (restore) trigger.focus({preventScroll: true});
  }

  function commit(chosen?: Date) {
    input.value = chosen ? display(iso(chosen)) : '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    close(true);
  }

  function focusCell(table: HTMLTableElement) {
    table.querySelector<HTMLButtonElement>('button[tabindex="0"]')?.focus();
  }

  function navigate(next: Date, focus?: HTMLTableElement) {
    if (!validYear(next)) return;
    cursor = next;
    render();
    if (focus) focusCell(focus);
  }

  function grid(table: HTMLTableElement, values: Date[], current: string, selected: string) {
    const body = table.tBodies[0];
    body.replaceChildren();
    const columns = table === days ? 7 : 4;
    const now = iso(today());
    let row: HTMLTableRowElement;
    values.forEach((day, i) => {
      if (i % columns === 0) row = body.insertRow();
      const cell = row.insertCell();
      if (!validYear(day)) return;
      const button = document.createElement('button');
      button.type = 'button';
      const key = iso(day);
      cell.setAttribute('aria-selected', String(key === selected));
      button.tabIndex = key === current ? 0 : -1;
      if (table === days) {
        button.textContent = String(day.getUTCDate());
        button.setAttribute('aria-label', dateLabel.format(day));
        if (key === now) button.setAttribute('aria-current', 'date');
        if (day.getUTCMonth() !== cursor.getUTCMonth()) button.className = 'adjacent';
        button.onclick = () => commit(day);
      } else if (table === years) {
        button.textContent = String(day.getUTCFullYear());
        button.onclick = () => navigate(day, months);
      } else {
        const name = monthLabel.format(day);
        button.textContent = name.slice(0, 3);
        button.setAttribute('aria-label', name);
        button.onclick = () => {
          periods.hidden = true;
          navigate(day, days);
        };
      }
      cell.appendChild(button);
    });
  }

  function render() {
    const year = cursor.getUTCFullYear();
    const month = cursor.getUTCMonth();
    const firstYear = Math.max(1, Math.min(9988, Math.floor(year / 12) * 12));
    const periodMode = !periods.hidden;
    const title = periodMode ? firstYear + ' – ' + (firstYear + 11) : monthLabel.format(cursor) + ' ' + year;
    period.querySelector('span')!.textContent = title;
    period.setAttribute('aria-label', title + (periodMode ? ', return to days' : ', choose month and year'));
    period.setAttribute('aria-expanded', String(periodMode));
    back.setAttribute('aria-label', periodMode ? 'Previous 12 years' : 'Previous month');
    forward.setAttribute('aria-label', periodMode ? 'Next 12 years' : 'Next month');
    back.disabled = periodMode ? firstYear === 1 : year === 1 && month === 0;
    forward.disabled = periodMode ? firstYear === 9988 : year === 9999 && month === 11;
    days.hidden = periodMode;
    if (periodMode) {
      grid(years, Array.from({length: 12}, (_, i) => shiftMonth(cursor, (firstYear + i - year) * 12)), iso(cursor), iso(cursor));
      grid(months, Array.from({length: 12}, (_, i) => shiftMonth(cursor, i - month)), iso(cursor), iso(cursor));
    } else {
      const start = 1 - date(year, month, 1).getUTCDay();
      grid(days, Array.from({length: 42}, (_, i) => date(year, month, start + i)), iso(cursor), priorityISO(input.value));
    }
  }

  function position() {
    if (calendar.hidden) return;
    const box = field.getBoundingClientRect();
    const viewport = window.visualViewport;
    const above = box.top - (viewport?.offsetTop ?? 0);
    const below = (viewport?.height ?? innerHeight) - above - box.height;
    const space = calendar.offsetHeight + 8;
    calendar.classList.toggle('above', below < space && above >= space);
    if (below < space && above < space) calendar.scrollIntoView({block: 'nearest'});
  }

  function open() {
    const selected = priorityISO(input.value);
    cursor = selected ? new Date(selected + 'T00:00:00Z') : today();
    periods.hidden = true;
    trigger.setAttribute('aria-expanded', 'true');
    calendar.hidden = false;
    render();
    position();
    focusCell(days);
  }

  input.addEventListener('input', () => {
    input.setCustomValidity(input.value.trim() && !priorityISO(input.value)
      ? 'Enter a valid date in MM/DD/YYYY format or leave this field blank.' : '');
  });
  input.addEventListener('change', () => {
    const selected = priorityISO(input.value);
    if (selected) input.value = display(selected);
  });
  input.addEventListener('keydown', event => {
    if (event.key !== 'ArrowDown') return;
    event.preventDefault();
    open();
  });
  trigger.onclick = () => calendar.hidden ? open() : close(true);
  period.onclick = () => {
    periods.hidden = !periods.hidden;
    render();
    focusCell(periods.hidden ? days : years);
  };
  back.onclick = () => navigate(shiftMonth(cursor, periods.hidden ? -1 : -144));
  forward.onclick = () => navigate(shiftMonth(cursor, periods.hidden ? 1 : 144));
  get('today').onclick = () => commit(today());
  get('clear').onclick = () => commit();

  calendar.addEventListener('keydown', event => {
    const table = (event.target as HTMLElement).closest('table');
    if (!table) return;
    const columns = table === days ? 7 : 4;
    const index = (event.target as HTMLElement).closest('td')!.cellIndex;
    const steps: Record<string, number> = {
      ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns,
      Home: -index, End: columns - index - 1
    };
    if (event.key === 'PageUp' || event.key === 'PageDown') {
      event.preventDefault();
      const delta = table === years ? 144 : table === months || event.shiftKey ? 12 : 1;
      navigate(shiftMonth(cursor, event.key === 'PageUp' ? -delta : delta), table);
    } else if (Object.hasOwn(steps, event.key)) {
      event.preventDefault();
      const step = steps[event.key];
      navigate(table === days
        ? date(cursor.getUTCFullYear(), cursor.getUTCMonth(), cursor.getUTCDate() + step)
        : shiftMonth(cursor, table === years ? step * 12 : step), table);
    }
  });
  field.addEventListener('keydown', event => {
    if (!calendar.hidden && event.key === 'Escape') {
      event.preventDefault();
      close(true);
    }
  });
  function dismiss(event: Event) {
    if (!calendar.hidden && (!field.contains(event.target as Node) || event.target === input)) close();
  }
  document.addEventListener('focusin', dismiss);
  document.addEventListener('pointerdown', dismiss);
  window.addEventListener('resize', position);
}
