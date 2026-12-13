import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import seed from '../src/data/verified.json' with { type: 'json' };

// Run against a local Worker or the built static site. No email or live data is needed.
const base = new URL(process.argv[2] ?? process.env.BASE_URL ?? process.env.PILOT_TEST_ORIGIN ?? 'http://localhost:8787');
assert(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname), 'Use a local server for this test.');
const executablePath = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = await chromium.launch({ executablePath });
const errors = [];

async function openPage(colorScheme, options = {}) {
  const page = await browser.newPage({ colorScheme, serviceWorkers: 'block', ...options });
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== base.origin || request.method() !== 'GET') {
      errors.push('Unexpected external or non-GET request');
      return route.abort();
    }
    if (url.pathname === '/api/bulletins') return route.fulfill({ json: seed });
    return route.continue();
  });
  return page;
}

async function checkTheme(page, expected) {
  const result = await page.evaluate(() => {
    const root = document.documentElement;
    return [root.dataset.theme, getComputedStyle(root).colorScheme];
  });
  assert.deepEqual(result, [expected, expected], page.url() + ' should use the ' + expected + ' theme');
}

async function checkCountryFocus(page) {
  const country = page.locator('#country');
  await country.click();
  assert(await page.locator('#country-list').isVisible());
  const [red, , blue, width] = await country.evaluate(input => {
    const style = getComputedStyle(input);
    return [...style.outlineColor.match(/\d+/g).map(Number), parseFloat(style.outlineWidth)];
  });
  assert(blue > red && width > 0, 'Country search should retain a visible blue focus indicator');
  await country.press('Escape');
}

try {
  for (const colorScheme of ['light', 'dark']) {
    const page = await openPage(colorScheme);
    for (const path of ['/guide/', '/sources/', '/terms/', '/manage/', '/']) {
      const response = await page.goto(base.origin + path);
      assert.equal(response.status(), 200, 'Missing page ' + path);
      await checkTheme(page, 'dark');
    }
    const toggle = page.locator('button#theme');
    assert(await toggle.isVisible());
    await checkCountryFocus(page);
    await page.emulateMedia({ colorScheme: colorScheme === 'dark' ? 'light' : 'dark' });
    await checkTheme(page, 'dark');
    await toggle.press('Enter');
    await checkTheme(page, 'light');
    await checkCountryFocus(page);
    assert.equal(await page.evaluate(() => localStorage.getItem('bulletin-watch-theme')), 'light');
    await page.emulateMedia({ colorScheme: 'dark' });
    await checkTheme(page, 'light');
    await page.reload();
    await checkTheme(page, 'light');
    await page.goto(base.origin + '/guide/');
    await checkTheme(page, 'light');
    await toggle.press('Space');
    await checkTheme(page, 'dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(base.origin + '/');
    await checkTheme(page, 'dark');
    await page.close();
  }

  const restricted = await openPage('light', { viewport: { width: 375, height: 812 } });
  await restricted.addInitScript(() => Object.defineProperty(window, 'localStorage', {
    get() { throw new DOMException('Storage is disabled', 'SecurityError'); }
  }));
  await restricted.goto(base.origin);
  await checkTheme(restricted, 'dark');
  await restricted.locator('button#theme').click();
  await checkTheme(restricted, 'light');
  await restricted.reload();
  await checkTheme(restricted, 'dark');
  assert.deepEqual(errors, []);
  console.log('Passed dark default, OS independence, keyboard switching, saved choices and blocked storage.');
} finally {
  await browser.close();
}
