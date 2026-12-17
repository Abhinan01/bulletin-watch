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

async function choose(page, id, value) {
  const source = page.locator('#' + id);
  const index = typeof value === 'number' ? value : await source.evaluate((select, value) =>
    Array.from(select.options).findIndex(option => option.value === value), value);
  assert(index >= 0, 'Missing choice for ' + id);
  await page.locator('#' + id + '-trigger').click();
  await page.locator('#' + id + '-option-' + index).click();
  assert.equal(await source.evaluate(select => select.selectedIndex), index);
}

async function chooseLookupFields(page, category = 'F1', country = 'Nepal', path = 'tracking') {
  await choose(page, 'category', category);
  await page.locator('#country').fill(country);
  await choose(page, 'path', path);
}

async function expectFieldError(page, id, control, message) {
  assert.equal(await page.locator('#' + id + '-error').innerText(), message);
  const field = page.locator('#' + control);
  assert.equal(await field.getAttribute('aria-invalid'), 'true');
  assert(await hasFocus(field));
}

async function expectErrors(page, controls) {
  const fields = page.locator('[aria-invalid=true]');
  assert.deepEqual(await fields.evaluateAll(items => items.map(item => item.id)), controls);
  assert.equal(await page.locator('.field-error:not(:empty):visible').count(), controls.length);
  if (controls.length) assert(await hasFocus(fields.first()));
  await checkReflow(page);
}

async function checkReflow(page) {
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Content exceeds the viewport');
}

// Keep the documentation images independent of the local D1 history and today's date.
async function useScreenshotEdition(page, emailEnabled = false) {
  await page.clock.setFixedTime(new Date('2026-12-16T18:00:00Z'));
  await page.route('**/api/bulletins', route => route.fulfill({ json: { ...seed, emailEnabled } }));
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
  const bulletins = await fetch(origin + '/api/bulletins', { redirect: 'error' });
  assert.equal(bulletins.status, 200, 'Local Worker could not load the bulletin');
  const publication = await bulletins.json();
  assert(publication.editions.length && publication.checkedAt, 'Missing bulletin data');

  const noScript = await browser.newPage({ javaScriptEnabled: false });
  await open(noScript);
  assert(await noScript.locator('#row-preview').isHidden(), 'The page revealed a row before JavaScript loaded');
  assert((await noScript.locator('noscript').allTextContents()).some(text => /JavaScript/i.test(text)));
  await noScript.close();

  const desktop = await browser.newPage({ viewport: { width: 1280, height: 980 }, colorScheme: 'light' });
  await useScreenshotEdition(desktop);
  await open(desktop);
  await checkReflow(desktop);
  assert(await desktop.getByRole('radio', { name: 'Family-sponsored' }).isChecked());
  assert.equal(await desktop.locator('#terms').isChecked(), false);
  for (const id of ['category', 'country', 'path', 'priority', 'email']) {
    assert.equal(await desktop.locator('#' + id).inputValue(), '', id + ' was prefilled');
  }
  assert(await desktop.locator('#lookup-button').isEnabled());
  assert(await desktop.locator('#signup-button').isDisabled());
  assert(await desktop.locator('#row-preview').isHidden());
  await desktop.screenshot({ path: output + '/desktop.png', fullPage: true });

  // Capture the README example and both pickers without entering an email or priority date.
  const example = await browser.newPage({ viewport: { width: 1280, height: 980 } });
  await useScreenshotEdition(example);
  await open(example);
  await example.getByRole('radio', { name: 'Employment-based' }).check();
  await example.locator('#category-trigger').click();
  await example.locator('#category-list').waitFor();
  await settleScreenshot(example);
  await example.screenshot({ path: output + '/category.png' });
  await example.keyboard.press('Escape');
  await chooseLookupFields(example, 'EB-2', 'Nepal', 'adjustment');
  await example.locator('#priority-trigger').click();
  await example.locator('#priority-calendar').waitFor();
  await settleScreenshot(example);
  await example.screenshot({ path: output + '/calendar.png' });
  await example.keyboard.press('Escape');
  await example.locator('#terms').check();
  await example.locator('#lookup-button').click();
  await example.locator('#row-preview').waitFor();
  assert.match(await example.locator('#summary').innerText(), /EB-2.*Nepal/is);
  await settleScreenshot(example);
  await example.screenshot({ path: 'previews/eb2-nepal-lookup.png', fullPage: true });
  await example.close();

  await desktop.keyboard.press('Tab');
  assert.equal(await desktop.evaluate(() => document.activeElement?.textContent), 'Skip to content');
  await tabTo(desktop, 'country');
  await desktop.keyboard.press('Enter');
  assert.equal(await desktop.locator('#country').inputValue(), '', 'Enter selected a country without a choice');
  assert(await desktop.locator('#row-preview').isHidden());
  await desktop.keyboard.press('ControlOrMeta+A');
  await desktop.keyboard.type('India');
  await desktop.keyboard.press('ArrowDown');
  await desktop.keyboard.press('Enter');
  assert.match(await desktop.locator('#mapping').innerText(), /India.*India/i);
  assert(await desktop.locator('#row-preview').isHidden(), 'Choosing a country revealed a row');
  await tabTo(desktop, 'lookup-button');
  await desktop.keyboard.press('Enter');
  await expectErrors(desktop, ['category-trigger', 'path-trigger', 'terms']);
  assert.equal(await desktop.locator('#terms-error').innerText(), 'Agree to the Terms of Service to continue.');
  assert(await desktop.locator('#row-preview').isHidden());
  await tabTo(desktop, 'terms');
  await desktop.keyboard.press('Space');
  assert(await desktop.locator('#terms-error').isHidden());
  await desktop.locator('#lookup-button').click();
  await expectFieldError(desktop, 'category', 'category-trigger', 'Choose a visa category.');
  await choose(desktop, 'category', 'F1');
  await desktop.locator('#country').fill('');
  await desktop.locator('#country').press('Escape');
  await desktop.locator('#lookup-button').click();
  await expectFieldError(desktop, 'area', 'country', 'Choose a country or area from the list.');
  await desktop.locator('#country').fill('India');
  await desktop.locator('#lookup-button').click();
  await expectFieldError(desktop, 'path', 'path-trigger', 'Choose a processing path.');
  await choose(desktop, 'path', 'tracking');
  await desktop.locator('#priority').fill('02/30/2024');
  await desktop.locator('#lookup-button').click();
  await expectFieldError(desktop, 'priority', 'priority', 'Enter a valid date in MM/DD/YYYY format or leave it blank.');
  await desktop.locator('#priority').fill('');
  await tabTo(desktop, 'lookup-button');
  await desktop.keyboard.press('Enter');
  await desktop.locator('#row-preview').waitFor();
  assert(await hasFocus(desktop.locator('#preview-title')));
  assert.match(await desktop.locator('#summary').innerText(), /India/i);
  for (const chart of ['filing', 'final']) assert((await desktop.locator('#' + chart).innerText()).trim());

  for (const change of [
    () => choose(desktop, 'category', 'F2A'),
    () => choose(desktop, 'path', 'adjustment'),
    () => desktop.locator('#priority').fill(privateDate),
    async () => {
      await desktop.getByRole('radio', { name: 'Employment-based' }).check();
      assert.equal(await desktop.locator('#category').inputValue(), '');
      await choose(desktop, 'category', 'EB-2');
    },
    () => desktop.locator('#area-mode').click(),
    () => choose(desktop, 'column', 1),
  ]) {
    await change();
    assert(await desktop.locator('#row-preview').isHidden(), 'A stale result remained after a changed selection');
    await desktop.locator('#lookup-button').click();
    await desktop.locator('#row-preview').waitFor();
  }
  await desktop.locator('#terms').uncheck();
  assert(await desktop.locator('#lookup-button').isEnabled());
  assert(await desktop.locator('#row-preview').isHidden(), 'Withdrawing agreement left the result visible');
  await desktop.emulateMedia({ colorScheme: 'dark' });
  assert.equal(await desktop.locator('html').evaluate(root => getComputedStyle(root).colorScheme), 'dark');

  // Simulate two releases and the Eastern month boundary without contacting the agencies.
  const rollover = await browser.newPage();
  const [november, december] = seed.editions;
  const checkedAt = '2027-01-01T04:59:59Z';
  const january = { ...december, month: '2027-01', verifiedAt: checkedAt, source: december.source.replace('december-2026', 'january-2027') };
  let response = { checkedAt, editions: [november, december] };
  await rollover.route('**/api/bulletins', route => route.fulfill({ json: response }));
  await rollover.clock.setFixedTime(new Date(checkedAt));
  await open(rollover);
  const reload = () => rollover.reload({ waitUntil: 'networkidle' });
  const tabs = rollover.getByRole('tablist');
  const current = tabs.getByRole('tab', { name: /current/i });
  const upcoming = tabs.getByRole('tab', { name: /upcoming/i });
  const badge = upcoming.locator('#upcoming-badge');
  assert.equal(await tabs.getByRole('tab').count(), 2);
  assert.equal(await rollover.locator('select#edition-switch, #edition-switch select').count(), 0);
  assert.doesNotMatch(await tabs.innerText(), /archived|november/i);
  assert.equal(await current.getAttribute('aria-selected'), 'true');
  assert(await upcoming.isVisible() && await upcoming.isDisabled());
  assert.equal(await upcoming.locator('.tab-month').innerText(), 'Coming Soon');
  assert(await badge.isHidden());
  await current.press('ArrowRight');
  assert(await hasFocus(current));

  response = { checkedAt, editions: [december, january], priorEdition: november };
  await reload();
  assert.equal(await current.getAttribute('aria-selected'), 'true');
  assert.equal(await upcoming.getAttribute('aria-selected'), 'false');
  assert(await upcoming.isEnabled() && await badge.isVisible());
  assert.equal(await upcoming.locator('.tab-month').innerText(), 'January 2027');
  assert.match(await badge.innerText(), /new/i);
  assert.equal(await rollover.locator('#official').getAttribute('href'), december.source);
  await rollover.getByRole('radio', { name: 'Employment-based' }).check();
  await chooseLookupFields(rollover, 'EB-2');
  await rollover.locator('#terms').check();
  await rollover.locator('#lookup-button').click();
  assert.equal(await rollover.locator('#prior-heading').innerText(), 'November 2026');
  assert.equal(await rollover.locator('#selected-heading').innerText(), 'December 2026');
  assert.equal(await rollover.locator('#filing-movement').innerText(), 'No change');
  await current.press('ArrowRight');
  assert(await hasFocus(upcoming));
  assert.equal(await upcoming.getAttribute('aria-selected'), 'true');
  assert.equal(await current.getAttribute('aria-selected'), 'false');
  assert.equal(await rollover.locator('#official').getAttribute('href'), january.source);
  assert(await badge.isHidden());
  assert(await rollover.locator('#row-preview').isHidden());
  await rollover.locator('#lookup-button').click();
  assert.equal(await rollover.locator('#prior-heading').innerText(), 'December 2026');
  assert.equal(await rollover.locator('#selected-heading').innerText(), 'January 2027');
  await upcoming.press('ArrowLeft');
  assert(await hasFocus(current));
  assert.equal(await current.getAttribute('aria-selected'), 'true');
  assert(await rollover.locator('#row-preview').isHidden());
  assert(await badge.isHidden());
  await reload();
  assert(await badge.isHidden(), 'A seen upcoming bulletin was announced again');

  await rollover.clock.setFixedTime(new Date('2027-01-01T05:00:00Z'));
  await reload();
  assert.equal(await current.getAttribute('aria-selected'), 'true');
  assert.equal(await rollover.locator('#official').getAttribute('href'), january.source);
  assert(await upcoming.isVisible() && await upcoming.isDisabled());
  assert.equal(await upcoming.locator('.tab-month').innerText(), 'Coming Soon');
  assert(await badge.isHidden());
  response = { checkedAt, editions: [december] };
  await reload();
  assert(await rollover.locator('#stale').isVisible());
  assert.equal(await current.locator('.tab-month').innerText(), 'Unavailable');
  await chooseLookupFields(rollover);
  await rollover.locator('#terms').check();
  await rollover.locator('#lookup-button').click();
  assert(await rollover.locator('#prior-heading').isHidden());
  assert.equal(await rollover.locator('#selected-heading').innerText(), 'December 2026');

  const february = { ...january, month: '2027-02', source: january.source.replace('january-2027', 'february-2027') };
  response = { checkedAt, editions: [january, february], priorEdition: december };
  await rollover.setViewportSize({ width: 375, height: 850 });
  await reload();
  assert(await badge.isVisible(), 'A newly published month needs its own badge');
  await checkReflow(rollover);
  const first = await current.boundingBox(), second = await upcoming.boundingBox();
  assert(first && second && first.x < second.x && Math.abs(first.y - second.y) < 2, 'Tabs must stay side by side on mobile');
  await reload();
  assert(await badge.isHidden(), 'The notice should appear only on the first visit, even without a click');
  await upcoming.click();
  assert.equal(await rollover.locator('#official').getAttribute('href'), february.source);
  await rollover.close();

  // Only the verified chart for this month, group and category gets a marker.
  const aos = await browser.newPage();
  const verification = { source: 'https://www.uscis.gov/visabulletininfo', verifiedAt: checkedAt };
  const family = { ...verification, chart: 'filing', overrides: { F2A: 'final' } };
  const editions = [
    { ...december, uscis: { family } },
    { ...january, uscis: {}, uscisPending: { family: verification } }
  ];
  await aos.clock.setFixedTime(new Date(checkedAt));
  await aos.route('**/api/bulletins', route => route.fulfill({ json: { checkedAt, editions } }));
  await open(aos);
  await chooseLookupFields(aos, 'F1', 'Nepal', 'adjustment');
  await aos.locator('#terms').check();
  const checkMarker = async chart => {
    await aos.locator('#lookup-button').click();
    await aos.locator('#row-preview').waitFor();
    const markers = aos.locator('#cutoffs th .uscis-marker:visible');
    assert.equal(await markers.count(), chart ? 1 : 0);
    if (chart) {
      const row = aos.locator('#cutoffs tr:has(#' + chart + ')');
      assert.deepEqual(await row.locator('th .uscis-marker:visible').allTextContents(), ['Your Filing Chart']);
    }
  };
  await checkMarker('filing');
  await choose(aos, 'category', 'F2A');
  await checkMarker('final');
  await choose(aos, 'path', 'tracking');
  await checkMarker();
  await choose(aos, 'path', 'adjustment');
  await checkMarker('final');
  await aos.locator('#upcoming').click();
  await checkMarker();
  await aos.close();

  // Accept test signup requests locally; no address or message is forwarded to the Worker or relay.
  const signup = await browser.newPage();
  const submitted = [];
  await useScreenshotEdition(signup, true);
  await signup.route('**/api/subscribe', async route => {
    submitted.push(route.request().postDataJSON());
    await route.fulfill({ status: 202, json: {} });
  });
  await open(signup);
  assert(await signup.locator('#signup-button').isEnabled());
  await signup.locator('#signup-button').click();
  await expectErrors(signup, ['category-trigger', 'country', 'path-trigger', 'terms', 'email']);
  await settleScreenshot(signup);
  await signup.screenshot({ path: output + '/validation.png', fullPage: true });
  await signup.locator('#priority').fill(privateDate);
  await signup.locator('#terms').check();
  await signup.locator('#signup-button').click();
  await expectFieldError(signup, 'category', 'category-trigger', 'Choose a visa category.');
  await choose(signup, 'category', 'F1');
  await signup.locator('#area-mode').click();
  assert.equal(await signup.locator('#column').inputValue(), '');
  await signup.locator('#signup-button').click();
  await expectFieldError(signup, 'area', 'column-trigger', 'Choose an official chart column.');
  await signup.locator('#area-mode').click();
  await signup.locator('#country').fill('Nepal');
  await signup.locator('#signup-button').click();
  await expectFieldError(signup, 'path', 'path-trigger', 'Choose a processing path.');
  await choose(signup, 'path', 'tracking');
  await signup.locator('#signup-button').click();
  await expectFieldError(signup, 'email', 'email', 'Enter your email address.');
  await signup.locator('#email').fill('invalid');
  await signup.locator('#email').press('Enter');
  await expectFieldError(signup, 'email', 'email', 'Enter a valid email address.');
  for (const address of ['name@localhost', 'name..name@sample.org', 'name@sample.123']) {
    await signup.locator('#email').fill(address);
    await signup.locator('#signup-button').click();
    await expectFieldError(signup, 'email', 'email', 'Enter a valid email address.');
  }
  await signup.locator('#email').fill('private+test@sub.MAILINATOR.com');
  await signup.locator('#signup-button').click();
  await signup.locator('#email-error').getByText(/Temporary email/).waitFor();
  await expectErrors(signup, ['email']);
  assert.equal(submitted.length, 0);
  assert(await signup.locator('#row-preview').isHidden());
  await signup.locator('#email').fill('browser@example.invalid');
  await signup.locator('#email').press('Enter');
  await signup.getByText(/Check your inbox for a link to confirm or manage alerts/).waitFor();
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
  await signup.locator('#terms').uncheck();
  await signup.locator('#email').press('Enter');
  await expectFieldError(signup, 'terms', 'terms', 'Agree to the Terms of Service to continue.');
  assert.equal(submitted.length, 1);
  assert(await signup.locator('#row-preview').isHidden());
  assert(!JSON.stringify(submitted).includes(privateDate));
  assert(!await signup.evaluate(date => JSON.stringify([localStorage, sessionStorage]).includes(date), privateDate));

  const offline = await browser.newPage();
  await offline.route('**/api/bulletins', route => route.abort());
  await open(offline);
  await chooseLookupFields(offline);
  assert(await offline.locator('#signup-button').isDisabled());
  assert(await offline.locator('#row-preview').isHidden());
  await offline.locator('#terms').check();
  assert(await offline.locator('#signup-button').isDisabled(), 'Agreement enabled signup while offline');
  await offline.locator('#lookup-button').click();
  await offline.locator('#row-preview').waitFor();
  await offline.close();

  const mobile = await browser.newPage({ viewport: { width: 375, height: 850 }, isMobile: true, hasTouch: true, colorScheme: 'light' });
  await useScreenshotEdition(mobile);
  await open(mobile);
  const termsLink = mobile.locator('#lookup-form a[href="/terms/"]');
  assert(await termsLink.isVisible());
  assert.equal(await mobile.locator('#official').getAttribute('target'), '_blank');
  await termsLink.tap();
  await mobile.getByRole('heading', { name: 'Terms of Service', level: 1 }).waitFor();
  assert.equal(await mobile.locator('article time').getAttribute('datetime'), TERMS_VERSION);
  await mobile.goBack();
  assert.equal(await mobile.locator('#terms').isChecked(), false, 'Reading the terms checked the box');
  await mobile.locator('#lookup-button').tap();
  await expectErrors(mobile, ['category-trigger', 'country', 'path-trigger', 'terms']);
  await chooseLookupFields(mobile);
  await mobile.locator('#terms').check();
  await mobile.locator('#lookup-button').tap();
  await mobile.locator('#row-preview').waitFor();
  assert.equal(await mobile.locator('#path-source').getAttribute('target'), null);
  await choose(mobile, 'path', 'adjustment');
  await mobile.locator('#lookup-button').tap();
  assert.equal(await mobile.locator('#path-source').getAttribute('target'), '_blank');
  await choose(mobile, 'path', 'tracking');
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
    await useScreenshotEdition(zoom);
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
  console.log('Passed edition tabs, first-visit badges, month rollover, explicit lookup and signup-first consent, editing and withdrawing consent, keyboard-only lookup, 375px mobile, 200% zoom, dark appearance, local priority-date privacy and recovery controls.');
} finally {
  await browser.close();
}
