import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const origin=process.env.PILOT_TEST_ORIGIN ?? 'http://localhost:8787';
assert(['localhost','127.0.0.1','[::1]'].includes(new URL(origin).hostname),'Use a local Worker for this test.');
const executablePath=process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser=await chromium.launch({executablePath});
const output='previews/pilot';
mkdirSync(output,{recursive:true});

async function reflows(page) {
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Content exceeds the viewport');
}

async function tabTo(page,id) {
  for(let count=0;count<30;count++){
    await page.keyboard.press('Tab');
    if(await page.evaluate(()=>document.activeElement?.id)===id) return;
  }
  assert.fail('Tab navigation did not reach #'+id);
}

try {
  const desktop=await browser.newPage({viewport:{width:1280,height:980},colorScheme:'light'});
  const unexpected=[];
  desktop.on('request',request=>{if(new URL(request.url()).origin!==origin) unexpected.push(request.url());});
  await desktop.goto(origin,{waitUntil:'networkidle'});
  await reflows(desktop);
  await desktop.screenshot({path:output+'/desktop.png'});
  await desktop.keyboard.press('Tab');
  assert.equal(await desktop.evaluate(()=>document.activeElement?.textContent),'Skip to content');
  await tabTo(desktop,'country');
  await desktop.keyboard.press('ControlOrMeta+A');
  await desktop.keyboard.type('India');
  await desktop.keyboard.press('ArrowDown');
  await desktop.keyboard.press('Enter');
  assert.match(await desktop.locator('#mapping').innerText(),/India.*INDIA/i);
  await tabTo(desktop,'priority');
  await desktop.locator('#priority').fill('1987-02-17');
  await desktop.emulateMedia({colorScheme:'dark'});
  assert.equal(await desktop.locator('html').evaluate(root=>getComputedStyle(root).backgroundColor),'rgb(24, 24, 24)');
  assert.deepEqual(unexpected,[]);

  // Exercise the browser's payload with a capture-only API. No real delivery can occur.
  await desktop.route('**/api/bulletins',async route=>{
    const response=await route.fetch();
    await route.fulfill({json:{...await response.json(),emailEnabled:true}});
  });
  let submitted;
  await desktop.route('**/api/subscribe',async route=>{
    submitted=route.request().postDataJSON();
    await route.fulfill({status:202,json:{}});
  });
  await desktop.reload({waitUntil:'networkidle'});
  await desktop.locator('#priority').fill('1987-02-17');
  await desktop.locator('#email').fill('browser@example.invalid');
  await desktop.locator('#email').press('Enter');
  await desktop.getByText(/If this request can be processed/).waitFor();
  assert.deepEqual(Object.keys(submitted).sort(),['area','category','email','group','manual','month','path']);
  assert(!JSON.stringify(submitted).includes('1987-02-17'));

  const mobile=await browser.newPage({viewport:{width:375,height:850},isMobile:true,hasTouch:true,colorScheme:'light'});
  await mobile.goto(origin,{waitUntil:'networkidle'});
  await reflows(mobile);
  await mobile.screenshot({path:output+'/mobile.png',fullPage:true});

  const zoomProfile=mkdtempSync(join(tmpdir(),'bulletin-watch-zoom-'));
  const zoomContext=await chromium.launchPersistentContext(zoomProfile,{executablePath,viewport:{width:1280,height:970},colorScheme:'light'});
  try {
    const zoom=zoomContext.pages()[0];
    await zoom.goto('chrome://settings/appearance');
    await zoom.evaluate(()=>chrome.settingsPrivate.setDefaultZoom(2));
    for(const route of ['/','/guide/','/sources/','/manage/']){
      await zoom.goto(origin+route,{waitUntil:'networkidle'});
      assert.equal(await zoom.evaluate(()=>innerWidth),640,'Chrome 200% zoom should halve the CSS viewport');
      await reflows(zoom);
      if(route==='/'){
        await tabTo(zoom,'country');
        assert(await zoom.locator('#country').evaluate(element=>element.matches(':focus-visible')));
        await zoom.screenshot({path:output+'/keyboard-200.png'});
      }
    }
    assert(await zoom.getByRole('button',{name:'Email me a management link'}).isVisible());
  } finally {
    await zoomContext.close();
    rmSync(zoomProfile,{recursive:true,force:true});
  }
  console.log('Desktop, 375px mobile, keyboard-only lookup, actual Chrome 200% zoom, dark appearance, private signup payload and recovery controls passed.');
} finally {
  await browser.close();
}
