// Keep the existing choice when the new category or column list still contains it.
export function setOptions(field: HTMLSelectElement, options: [string, string][]) {
  const old = field.value;
  field.replaceChildren(...options.map(([value, label]) => new Option(label, value)));
  if (field.dataset.placeholder || options.some(([value]) => value === old)) field.value = old;
}

// Native selects remain the data source for the lookup and preference forms.
// The visible controls use the same listbox and focus treatment as country search.
export function enhanceChoices() {
  const controls = [...document.querySelectorAll<HTMLSelectElement>('.picker select')].map(install);
  return () => controls.forEach(sync => sync());
}

function install(field: HTMLSelectElement) {
  const box = field.parentElement!;
  const trigger = box.querySelector<HTMLButtonElement>('button')!;
  const value = trigger.querySelector<HTMLElement>('.chosen')!;
  const list = box.querySelector<HTMLUListElement>('ul')!;
  const label = field.labels?.[0] ?? document.querySelector<HTMLLabelElement>('[data-labels="' + field.id + '"]')!;
  if (!label.id) label.id = field.id + '-label';
  if (label.htmlFor === field.id) label.htmlFor = trigger.id;
  for (const node of [trigger, list]) node.setAttribute('aria-labelledby', label.id);
  field.hidden = true;
  trigger.hidden = false;
  let active = -1;
  let prefix = '';
  let lastKey = 0;

  function sync() {
    value.textContent = field.selectedOptions[0]?.textContent ?? field.dataset.placeholder ?? 'Choose an option';
    trigger.disabled = field.disabled || !field.options.length;
  }
  function close() {
    list.hidden = true;
    prefix = '';
    trigger.setAttribute('aria-expanded', 'false');
    trigger.removeAttribute('aria-activedescendant');
  }
  function highlight(index: number) {
    list.children[active]?.classList.remove('highlight');
    active = Math.min(field.options.length - 1, Math.max(0, index));
    const item = list.children[active] as HTMLElement;
    item.classList.add('highlight');
    trigger.setAttribute('aria-activedescendant', item.id);
    if (item.offsetTop < list.scrollTop) list.scrollTop = item.offsetTop;
    const end = item.offsetTop + item.offsetHeight;
    if (end > list.scrollTop + list.clientHeight) list.scrollTop = end - list.clientHeight;
  }
  function open() {
    if (!list.hidden) return;
    list.replaceChildren(...Array.from(field.options, (option, index) => {
      const item = document.createElement('li');
      item.id = field.id + '-option-' + index;
      item.textContent = option.text;
      item.dataset.index = String(index);
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(option.selected));
      return item;
    }));
    trigger.setAttribute('aria-expanded', 'true');
    list.hidden = false;
    const bounds = trigger.getBoundingClientRect();
    const below = window.innerHeight - bounds.bottom;
    const above = below < Math.min(256, list.scrollHeight + 16) && bounds.top > below;
    list.classList.toggle('above', above);
    list.style.maxHeight = Math.max(96, Math.min(264, (above ? bounds.top : below) - 14)) + 'px';
    active = -1;
    if (field.selectedIndex >= 0) highlight(field.selectedIndex);
  }
  function commit() {
    close();
    if (active < 0 || field.selectedIndex === active) return;
    field.selectedIndex = active;
    sync();
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }
  trigger.addEventListener('click', () => {
    trigger.focus({ preventScroll: true });
    if (list.hidden) open();
    else close();
  });
  trigger.addEventListener('blur', close);
  list.addEventListener('pointerdown', event => event.preventDefault());
  list.addEventListener('click', event => {
    const item = (event.target as Element).closest<HTMLElement>('[role=option]');
    if (!item) return;
    active = Number(item.dataset.index);
    commit();
  });
  trigger.addEventListener('keydown', event => {
    if (event.ctrlKey || event.metaKey) return;
    const { key } = event;
    if (key === 'Tab') {
      if (!list.hidden) commit();
      return;
    }
    if (key === 'Escape') {
      if (!list.hidden) {
        event.preventDefault();
        close();
      }
      return;
    }
    if (key === 'Enter' || key === ' ') {
      event.preventDefault();
      if (list.hidden) open();
      else commit();
      return;
    }
    if (['ArrowDown','ArrowUp','Home','End','PageUp','PageDown'].includes(key)) {
      event.preventDefault();
      const closed = list.hidden;
      open();
      if (key === 'Home') highlight(0);
      else if (key === 'End') highlight(field.options.length - 1);
      else if (active < 0) highlight(key === 'ArrowUp' || key === 'PageUp' ? field.options.length - 1 : 0);
      else if (!closed) highlight(active + (key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : key === 'PageDown' ? 5 : -5));
      return;
    }
    if (key.length !== 1 || event.altKey) return;
    event.preventDefault();
    open();
    const now = performance.now();
    prefix = (now - lastKey > 750 ? '' : prefix) + key.toLowerCase();
    lastKey = now;
    const options = Array.from(field.options, option => option.text.toLowerCase());
    const start = options.findIndex(text => text.startsWith(prefix));
    const match = start < 0 ? options.findIndex(text => text.includes(prefix)) : start;
    if (match >= 0) highlight(match);
  });
  field.addEventListener('change', sync);
  sync();
  return () => { close(); sync(); };
}
