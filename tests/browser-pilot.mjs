import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import seed from '../src/data/verified.json' with { type: 'json' };
import { TERMS_VERSION } from '../src/lib/terms.ts';

const origin = new URL(process.env.PILOT_TEST_ORIGIN ?? 'http://localhost:8787').origin;
assert(['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname), 'Use a local Worker for this test.');
const executablePath = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = await chromium.launch({ executablePath });
const output = 'previews/pilot';
const privateDate = '1987-02-17';
const unexpected = [];
mkdirSync(output, { recursive: true });

async function checkReflow(page) {
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Content exceeds the viewport');
}

async function settleScreenshot(page, targetId) {
  await page.evaluate(async id => {
    await document.fonts.ready;
    if (id) document.getElementById(id).scrollIntoView({ block: 'center', behavior: 'instant' });
    else scrollTo({ top: 0, behavior: 'instant' });
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, targetId);
}

async function hasFocus(locator) {
  return locator.evaluate(element => element === document.activeElement);
}

async function tabTo(page, id) {
  const target = page.locator('#' + id);
  for (let count = 0; count < 45; count++) {
    if (await hasFocus(target)) return;
    await page.keyboard.press('Tab');
  }
  assert.fail('Tab navigation did not reach #' + id);
}

async function open(page) {
  page.on('pageerror', error => unexpected.push(error.message));
  await page.route('**/*', async route => {
    const url = route.request().url();
    if (new URL(url).origin !== origin || url.includes(privateDate) || route.request().postData()?.includes(privateDate)) {
      unexpected.push('External request or priority date in a request');
      return route.abort();
    }
    return route.fallback();
  });
  await page.goto(origin, { waitUntil: 'networkidle' });
}

try {
  const noScript = await browser.newPage({ javaScriptEnabled: false });
  await open(noScript);
  assert(await noScript.locator('#row-preview').isHidden(), 'The page revealed a row before JavaScript loaded');
  assert((await noScript.locator('noscript').allTextContents()).some(text => /JavaScript/i.test(text)));
  await noScript.close();

  const desktop = await browser.newPage({ viewport: { width: 1280, height: 980 }, colorScheme: 'light' });
  await open(desktop);
  await checkReflow(desktop);
  assert.equal(await desktop.locator('#terms').isChecked(), false);
  assert(await desktop.locator('#row-preview').isHidden());
  await desktop.screenshot({ path: output + '/desktop.png', fullPage: true });

  await desktop.keyboard.press('Tab');
  assert.equal(await desktop.evaluate(() => document.activeElement?.textContent), 'Skip to content');
  await tabTo(desktop, 'country');
  await desktop.keyboard.press('Enter');
  assert.equal(await desktop.locator('#country').inputValue(), 'Nepal', 'Enter replaced the selected country');
  assert(await desktop.locator('#row-preview').isHidden());
  await desktop.keyboard.press('ControlOrMeta+A');
  await desktop.keyboard.type('India');
  await desktop.keyboard.press('ArrowDown');
  await desktop.keyboard.press('Enter');
  assert.match(await desktop.locator('#mapping').innerText(), /India.*India/i);
  assert(await desktop.locator('#row-preview').isHidden(), 'Choosing a country revealed a row');
  await tabTo(desktop, 'lookup-button');
  await desktop.keyboard.press('Enter');
  assert(await hasFocus(desktop.locator('#terms')), 'Lookup did not identify the required checkbox');
  assert(await desktop.locator('#row-preview').isHidden());
  await desktop.keyboard.press('Space');
  await tabTo(desktop, 'lookup-button');
  await desktop.keyboard.press('Enter');
  await desktop.locator('#row-preview').waitFor();
  assert(await hasFocus(desktop.locator('#preview-title')));
  assert.match(await desktop.locator('#summary').innerText(), /India/i);
  for (const chart of ['filing', 'final']) assert((await desktop.locator('#' + chart).innerText()).trim());

  for (const change of [
    () => desktop.locator('#category').selectOption('F2A'),
    () => desktop.locator('#path').selectOption('adjustment'),
    () => desktop.locator('#priority').fill(privateDate),
    () => desktop.getByRole('radio', { name: 'Employment-based' }).check(),
    () => desktop.locator('#area-mode').click(),
    () => desktop.locator('#column').selectOption({ index: 1 }),
    async () => {
      const alternate = await desktop.locator('#edition-switch option:not(:checked)').first().getAttribute('value');
      await desktop.locator('#edition-switch').selectOption(alternate);
    },
  ]) {
    await change();
    assert(await desktop.locator('#row-preview').isHidden(), 'A stale result remained after a changed selection');
    await desktop.locator('#lookup-button').click();
    await desktop.locator('#row-preview').waitFor();
  }
  await desktop.locator('#terms').uncheck();
  assert(await desktop.locator('#row-preview').isHidden(), 'Withdrawing agreement left the result visible');
  await desktop.emulateMedia({ colorScheme: 'dark' });
  assert.equal(await desktop.locator('html').evaluate(root => getComputedStyle(root).colorScheme), 'dark');

  // Simulate January publication and the Eastern-time month boundary entirely in this tab.
  const rollover = await browser.newPage();
  const [november, december] = seed.editions;
  const january = { ...december, month: '2027-01' };
  let response = { ...seed, editions: [december, january], priorEdition: november };
  await rollover.route('**/api/bulletins', route => route.fulfill({ json: response }));
  await rollover.clock.setFixedTime(new Date('2027-01-01T04:59:59Z'));
  await open(rollover);
  const picker = rollover.locator('#edition-switch');
  assert.equal(await picker.inputValue(), '2026-12');
  assert.match(await picker.innerText(), /January 2027 · Upcoming/);
  await rollover.getByRole('radio', { name: 'Employment-based' }).check();
  await rollover.locator('#category').selectOption('EB-2');
  await rollover.locator('#terms').check();
  await rollover.locator('#lookup-button').click();
  assert.equal(await rollover.locator('#prior-heading').innerText(), 'November 2026');
  assert.equal(await rollover.locator('#selected-heading').innerText(), 'December 2026');
  assert.equal(await rollover.locator('#filing-movement').innerText(), 'No change');
  assert.match(await rollover.locator('#upcoming').innerText(), /January 2027/);
  await rollover.locator('#upcoming').click();
  assert.equal(await picker.inputValue(), '2027-01');
  assert(await rollover.locator('#row-preview').isHidden());
  assert.equal(await rollover.locator('#edition-status').innerText(), 'Upcoming');
  await rollover.locator('#lookup-button').click();
  assert.equal(await rollover.locator('#prior-heading').innerText(), 'December 2026');
  assert.equal(await rollover.locator('#selected-heading').innerText(), 'January 2027');
  await rollover.clock.setFixedTime(new Date('2027-01-01T05:00:00Z'));
  await rollover.goto(origin, { waitUntil: 'networkidle' });
  assert.equal(await picker.inputValue(), '2027-01');
  assert(await rollover.locator('#upcoming').isHidden());
  assert(await rollover.locator('#edition-status').isHidden());
  response = { ...seed, editions: [december] };
  await rollover.reload({ waitUntil: 'networkidle' });
  assert.equal(await picker.inputValue(), '2026-12');
  assert(await rollover.locator('#stale').isVisible());
  await rollover.locator('#terms').check();
  await rollover.locator('#lookup-button').click();
  assert(await rollover.locator('#prior-heading').isHidden());
  await rollover.close();

  // Accept test signup requests locally; no address or message is forwarded to the Worker or relay.
  const signup = await browser.newPage();
  const submitted = [];
  await signup.clock.setFixedTime(new Date(seed.checkedAt));
  await signup.route('**/api/bulletins', route => route.fulfill({ json: { ...seed, emailEnabled: true } }));
  await signup.route('**/api/subscribe', async route => {
    submitted.push(route.request().postDataJSON());
    await route.fulfill({ status: 202, json: {} });
  });
  await open(signup);
  await signup.locator('#priority').fill(privateDate);
  await signup.locator('#email').fill('browser@example.invalid');
  await signup.locator('#email').press('Enter');
  assert(await hasFocus(signup.locator('#terms')), 'Signup did not identify the required checkbox');
  assert.equal(submitted.length, 0);
  assert(await signup.locator('#row-preview').isHidden());
  await signup.locator('#terms').check();
  await signup.locator('#email').press('Enter');
  await signup.getByText(/If this request can be processed/).waitFor();
  assert.equal(submitted.length, 1);
  assert.deepEqual(Object.keys(submitted[0]).sort(), ['acceptedTermsVersion', 'area', 'category', 'email', 'group', 'manual', 'month', 'path']);
  assert.equal(submitted[0].acceptedTermsVersion, TERMS_VERSION);
  assert.equal(submitted[0].area, 'NP');
  assert.equal(submitted[0].category, 'F1');
  assert.equal(submitted[0].email, 'browser@example.invalid');
  assert(await signup.locator('#row-preview').isHidden(), 'Email signup triggered an unrequested lookup');
  await signup.locator('#email').fill('incomplete');
  await signup.locator('#lookup-button').click();
  await signup.locator('#row-preview').waitFor();
  assert.equal(submitted.length, 1, 'Looking up a row submitted another signup');
  assert(!JSON.stringify(submitted).includes(privateDate));
  assert(!await signup.evaluate(date => JSON.stringify([localStorage, sessionStorage]).includes(date), privateDate));

  const offline = await browser.newPage();
  await offline.route('**/api/bulletins', route => route.abort());
  await open(offline);
  assert(await offline.locator('#signup-button').isDisabled());
  assert(await offline.locator('#row-preview').isHidden());
  await offline.locator('#terms').check();
  await offline.locator('#lookup-button').click();
  await offline.locator('#row-preview').waitFor();
  await offline.close();

  const mobile = await browser.newPage({ viewport: { width: 375, height: 850 }, isMobile: true, hasTouch: true, colorScheme: 'light' });
  await open(mobile);
  const termsLink = mobile.locator('#lookup-form a[href="/terms/"]');
  assert(await termsLink.isVisible());
  assert.equal(await mobile.locator('#official').getAttribute('target'), '_blank');
  await termsLink.tap();
  await mobile.getByRole('heading', { name: 'Terms of Service', level: 1 }).waitFor();
  await mobile.goBack();
  assert.equal(await mobile.locator('#terms').isChecked(), false, 'Reading the terms checked the box');
  await mobile.locator('#terms').check();
  await mobile.locator('#lookup-button').tap();
  await mobile.locator('#row-preview').waitFor();
  assert.equal(await mobile.locator('#path-source').getAttribute('target'), null);
  await mobile.locator('#path').selectOption('adjustment');
  await mobile.locator('#lookup-button').tap();
  assert.equal(await mobile.locator('#path-source').getAttribute('target'), '_blank');
  await mobile.locator('#path').selectOption('tracking');
  await mobile.locator('#lookup-button').tap();
  assert.equal(await mobile.locator('#path-source').getAttribute('target'), null);
  await checkReflow(mobile);
  await settleScreenshot(mobile);
  await mobile.screenshot({ path: output + '/mobile.png', fullPage: true });

  const zoomProfile = mkdtempSync(join(tmpdir(), 'bulletin-watch-zoom-'));
  const zoomContext = await chromium.launchPersistentContext(zoomProfile, { executablePath, viewport: { width: 1280, height: 970 }, colorScheme: 'light' });
  try {
    const zoom = zoomContext.pages()[0];
    await zoom.goto('chrome://settings/appearance');
    await zoom.evaluate(() => chrome.settingsPrivate.setDefaultZoom(2));
    for (const path of ['/', '/guide/', '/sources/', '/terms/', '/manage/']) {
      const response = await zoom.goto(origin + path, { waitUntil: 'networkidle' });
      assert.equal(response.status(), 200, 'Unavailable page ' + path);
      assert.equal(await zoom.evaluate(() => innerWidth), 640, 'Chrome 200% zoom should halve the CSS viewport');
      await checkReflow(zoom);
      if (path === '/') {
        await tabTo(zoom, 'terms');
        assert(await zoom.locator('#terms').evaluate(element => element.matches(':focus-visible')));
        await settleScreenshot(zoom, 'terms');
        // Capture the composited viewport at native scale, including Chrome's actual page zoom.
        const cdp = await zoomContext.newCDPSession(zoom);
        try {
          const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
          writeFileSync(output + '/keyboard-200.png', Buffer.from(data, 'base64'));
        } finally {
          await cdp.detach();
        }
      }
      if (path === '/terms/') assert(await zoom.getByRole('heading', { level: 1, name: /terms of service/i }).isVisible());
    }
    assert(await zoom.getByRole('button', { name: 'Email me a management link' }).isVisible());
  } finally {
    await zoomContext.close();
    rmSync(zoomProfile, { recursive: true, force: true });
  }
  assert.deepEqual(unexpected, []);
  console.log('Passed explicit lookup and signup-first consent, editing and withdrawing consent, keyboard-only lookup, 375px mobile, 200% zoom, dark appearance, local priority-date privacy and recovery controls.');
} finally {
  await browser.close();
}
