// Run after npm run email:preview. All sizes use the same rendered message.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const html = await readFile('previews/eb2-nepal.html', 'utf8');
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--blink-settings=imagesEnabled=false']
});
const backgrounds = new Map();
try {
  for (const colorScheme of ['light', 'dark']) {
    const page = await browser.newPage({ javaScriptEnabled: false, offline: true, deviceScaleFactor: 1, colorScheme });
    await page.route('**/*', route => route.abort());
    await page.setContent(html);
    for (const width of [320, 375, 540, 600, 900]) {
      await page.setViewportSize({ width, height: 1800 });
      const size = colorScheme + ' ' + width + 'px';
      const text = (await page.locator('body').innerText()).toLowerCase().replace(/[^a-z0-9]+/g, ' ');
      for (const detail of ['example', 'july 2030', 'eb 2', 'nepal', 'uscis', 'dates for filing',
        'final action dates', '17 june 2024', '1 july 2024', '1 may 2024', '14 days']) {
        assert(text.includes(detail), size + ' missing ' + detail);
      }
      const marker = page.locator('.charts th .uscis-marker:visible');
      assert.equal(await marker.count(), 1, size);
      assert.match(await marker.locator('..').innerText(), /Dates for Filing\s*→ Your Filing Chart/, size);
      assert.equal(await page.locator('.guide').innerText(), 'For EB-2 in July 2030, USCIS uses Dates for Filing. Your cutoff is 1 July 2024.', size);
      for (const href of ['https://travel.state.gov/', 'https://www.uscis.gov/', '#preferences/', '#unsubscribe/']) {
        assert(await page.locator('a[href*="' + href + '"]:visible').count(), size + ' missing link ' + href);
      }
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), size + ' overflows');
      const background = await page.locator('body').evaluate(body => getComputedStyle(body).backgroundColor);
      if (colorScheme === 'light') backgrounds.set(width, background);
      else assert.notEqual(background, backgrounds.get(width), size + ' did not switch themes');
      if (width === 375 || width === 900) {
        const suffix = (width === 900 ? '-desktop' : '') + (colorScheme === 'dark' ? '-dark' : '');
        const height = await page.locator('body').evaluate(body => body.offsetHeight);
        await page.screenshot({ path: 'previews/eb2-nepal' + suffix + '.png', clip: { x:0, y:0, width, height } });
      }
    }
    await page.close();
  }
  console.log('Checked 5 widths in both themes and saved mobile and desktop previews with images and network disabled.');
} finally {
  await browser.close();
}
