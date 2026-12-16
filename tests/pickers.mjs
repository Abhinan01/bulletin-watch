import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import seed from '../src/data/verified.json' with { type: 'json' };

const origin = new URL(process.env.PILOT_TEST_ORIGIN ?? 'http://localhost:8787').origin;
assert(['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname));
const executablePath = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = await chromium.launch({ executablePath });
const errors = [];
const changes = [];

async function open(path, width, height) {
  const page = await browser.newPage({ viewport: { width, height }, hasTouch: width < 500 });
  page.setDefaultTimeout(5000);
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.setFixedTime(new Date('2026-12-13T18:00:00Z'));
  await page.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === origin) {
      if (url.pathname === '/api/bulletins') return route.fulfill({ json: seed });
      if (url.pathname === '/api/manage') {
        const data = request.postDataJSON();
        if (data.action === 'preferences') return route.fulfill({ json: {
          pref_group: 'employment', category: 'EB-2', area: 'NP', manual: 0, path: 'adjustment'
        } });
        if (data.action === 'update') {
          changes.push(data);
          return route.fulfill({ json: {} });
        }
      }
      if (request.method() === 'GET' && !url.search && !url.pathname.startsWith('/api/')) return route.continue();
    }
    errors.push('Unexpected request');
    return route.abort();
  });
  await page.goto(origin + path, { waitUntil: 'networkidle' });
  return page;
}

async function surface(locator) {
  assert(await locator.isVisible());
  return locator.evaluate(element => {
    const s = getComputedStyle(element);
    return [s.backgroundColor, s.color, s.borderColor, s.borderRadius, s.fontFamily];
  });
}

async function fits(locator) {
  assert(await locator.evaluate(element => {
    const r = element.getBoundingClientRect();
    return r.left >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 && r.top >= -1 &&
      element.scrollWidth <= element.clientWidth && document.documentElement.scrollWidth <= innerWidth;
  }), 'Popup must fit in the viewport');
}

try {
  for (const [width, height] of [[1366, 925], [375, 740], [320, 480]]) {
    const page = await open('/', width, height);
    const field = id => page.locator('#' + id);
    const category = page.getByRole('combobox', { name: 'Visa category' });
    assert.equal(await field('category').inputValue(), '');
    const date = field('priority');
    const panel = field('priority-calendar');
    for (const theme of ['dark', 'light']) {
      if (theme === 'light') await field('theme').click();
      await field('country').click();
      const reference = await surface(field('country-list'));
      await page.keyboard.press('Escape');
      await category.click();
      assert.deepEqual(await surface(field('category-list')), reference);
      await fits(field('category-list'));
      const selectedCategory = await field('category').inputValue();
      await category.press('End');
      await category.press('Escape');
      assert.equal(await field('category').inputValue(), selectedCategory);
      await category.press('ArrowDown');
      await page.keyboard.type('F2B');
      await category.press('Enter');
      assert.equal(await field('category').inputValue(), 'F2B');
      await category.press('Home');
      await category.press('Tab');
      assert.equal(await field('category').inputValue(), 'F1');
      await field('path-trigger').click();
      await fits(field('path-list'));
      assert.deepEqual(await surface(field('path-list')), reference);
      await page.keyboard.press('Escape');
      await field('priority-trigger')[width < 500 ? 'tap' : 'click']();
      await fits(panel);
      assert.deepEqual(await surface(panel), reference);
      await page.keyboard.press('Escape');
      assert(await panel.isHidden());
      assert(await field('priority-trigger').evaluate(button => document.activeElement === button));
      await date.fill('02/29/2023');
      assert.equal(await date.evaluate(input => input.validity.valid), false);
      await date.fill('01312024');
      await date.press('ArrowDown');
      await page.keyboard.press('PageDown');
      await page.keyboard.press('Enter');
      assert.equal(await date.inputValue(), '02/29/2024');
      await field('priority-trigger').click();
      await field('priority-period').click();
      await fits(panel);
      await field('priority-years').getByRole('button', { name: '2025' }).click();
      await field('priority-months').getByRole('button', { name: 'March' }).click();
      await field('priority-days').getByRole('button', { name: 'March 20, 2025' }).click();
      assert.equal(await date.inputValue(), '03/20/2025');
      await field('priority-trigger').click();
      await field('priority-clear').click();
      assert.equal(await date.inputValue(), '');
    }
    await page.getByRole('radio', { name: 'Employment-based' }).check();
    await category.click();
    await page.keyboard.type('EB-2');
    await category.press('Enter');
    await field('country').fill('Nepal');
    await field('path-trigger').press('ArrowDown');
    await field('path-trigger').press('Enter');
    await field('terms').check();
    for (const day of [14, 15, 16]) {
      await date.fill('03/' + day + '/2026');
      await field('lookup-button').click();
      assert.match(await field('filing-compare').innerText(), day === 14 ? /earlier/ : /on or after/);
    }
    await page.close();
  }

  const page = await open('/manage/#preferences/' + 'a'.repeat(64), 375, 740);
  assert.equal(new URL(page.url()).hash, '');
  assert(await page.locator('#recover').isHidden());
  assert.equal(await page.getByRole('combobox').count(), 5);
  assert.match(await page.locator('#pref-category-trigger').innerText(), /EB-2/);
  const group = page.getByRole('combobox', { name: 'Preference group' });
  await group.tap();
  await page.getByRole('option', { name: 'Family-sponsored' }).tap();
  assert.equal(await page.locator('#pref-area-trigger').innerText(), 'Nepal');
  const mode = page.getByRole('combobox', { name: 'Choose by' });
  await mode.press('End');
  await mode.press('Enter');
  assert.match(await page.locator('#pref-area-trigger').innerText(), /All Chargeability Areas/);
  await mode.press('Home');
  await mode.press('Enter');
  assert.equal(await page.locator('#pref-area-trigger').innerText(), 'Nepal');
  const country = page.getByRole('combobox', { name: 'Country or area' });
  await country.click();
  await page.keyboard.type('india');
  await country.press('Enter');
  await page.getByRole('button', { name: 'Save preferences' }).click();
  await page.getByText(/Preferences saved/).waitFor();
  assert.equal(changes.length, 1);
  assert.deepEqual([changes[0].group, changes[0].category, changes[0].area], ['family', 'F1', 'IN']);
  assert.deepEqual(errors, []);
  console.log('Passed theme matching, keyboard and touch selection, calendar, cutoff comparisons and preference edits.');
} finally {
  await browser.close();
}
