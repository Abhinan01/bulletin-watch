import assert from 'node:assert/strict';
import { resolve, sep } from 'node:path';
import test, { after } from 'node:test';
import { chromium } from 'playwright-core';
import seed from '../src/data/verified.json' with {type:'json'};

// Run after the static build. All browser traffic is intercepted, including API calls.
const root = resolve(process.env.UI_TEST_DIST ?? 'dist');
const base = 'http://localhost:8787';
const browser = await chromium.launch({executablePath:process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
after(() => browser.close());
const december = seed.editions[1];
const checkedAt = '2027-01-01T04:59:59Z';
const january = {...december, month:'2027-01', verifiedAt:checkedAt, source:december.source.replace('december-2026','january-2027')};

async function start(t, data={}) {
  const page=await browser.newPage({viewport:{width:375,height:740}, hasTouch:true});
  page.setDefaultTimeout(2500);
  const errors=[];
  t.after(async()=>{await page.close();assert.deepEqual(errors,[])});
  page.on('pageerror',error=>errors.push(error.message));
  await page.clock.install({time:new Date('2027-01-01T04:59:50Z')});
  await page.clock.pauseAt(new Date(checkedAt));
  await page.route('**/*',route=>{
    const request=route.request();
    const url=new URL(request.url());
    if(url.origin!==base || url.search) {errors.push('Unexpected external request or query');return route.abort();}
    if(url.pathname==='/api/bulletins') return route.fulfill({json:data.sources ?? {...seed,emailEnabled:true}});
    if(url.pathname==='/api/manage') {
      const body=request.postDataJSON();
      if(body.action==='preferences')return route.fulfill({json:{pref_group:'employment',category:'EB-2',area:'NP',manual:0,path:'tracking'}});
      if(data.manage)return data.manage(route,body);
    }
    if(request.method()!=='GET'||url.pathname.startsWith('/api/')){errors.push('Unexpected API request');return route.abort();}
    const file=resolve(root,'.'+url.pathname+(url.pathname.endsWith('/')?'index.html':''));
    if(!file.startsWith(root+sep))return route.abort();
    return route.fulfill({path:file});
  });
  await page.goto(base+(data.path??'/'),{waitUntil:'networkidle'});
  return page;
}

test('Switching to manual mode preserves the country’s official column',async t=>{
  const page=await start(t);
  await page.locator('#country').fill('India');
  await page.locator('#area-mode').click();
  assert.match(await page.locator('#column').inputValue(),/^India$/i);
});

test('Country search accepts “and” in place of an ampersand',async t=>{
  const page=await start(t);
  const input=page.locator('#country');
  await input.fill('Trinidad and Tobago');
  assert(await input.evaluate(field=>field.validity.valid));
  await input.press('Enter');
  assert.equal(await input.inputValue(),'Trinidad & Tobago');
  assert.match(await page.locator('#mapping').innerText(),/^Trinidad & Tobago → All Chargeability/);
});

test('Invalid API responses leave email disabled and the last verified bulletin usable',async t=>{
  const page=await start(t,{sources:{checkedAt,emailEnabled:true,editions:[]}});
  assert(await page.locator('#signup-button').isDisabled());
  await page.locator('#category-trigger').press('ArrowDown');
  await page.locator('#category-trigger').press('Enter');
  await page.locator('#country').fill('Nepal');
  await page.locator('#path-trigger').press('ArrowDown');
  await page.locator('#path-trigger').press('Enter');
  await page.locator('#terms').check();
  await page.locator('#lookup-button').click();
  assert.equal(await page.locator('#selected-heading').innerText(),'December 2026');
});

test('An already open page rolls over at Eastern midnight without reloading',async t=>{
  const page=await start(t,{sources:{checkedAt,editions:[december,january]}});
  assert.equal(await page.locator('#current-month').innerText(),'December 2026');
  await page.clock.fastForward(2000);
  assert.equal(await page.locator('#current-month').innerText(),'January 2027');
  assert.equal(await page.locator('#official').getAttribute('href'),january.source);
});

test('Keyboard users can skip to content without losing their private management action',async t=>{
  const page=await start(t,{path:'/manage/#preferences/'+'a'.repeat(64)});
  assert(await page.locator('#prefs').isVisible());
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.clock.runFor(100);
  assert(await page.locator('#prefs').isVisible());
  assert(!page.url().includes('a'.repeat(64)));
});

test('A pending unsubscribe cannot be submitted twice',async t=>{
  const requests=[];
  const page=await start(t,{path:'/manage/#preferences/'+'b'.repeat(64),manage:(route,body)=>{
    requests.push(body.action);
    return route.fulfill({json:{}});
  }});
  await page.locator('#unsubscribe-here').evaluate(button=>{button.click();button.click()});
  await page.getByText('You are unsubscribed from this row.').waitFor();
  assert.deepEqual(requests,['unsubscribe']);
});

test('Monthly updates reject invalid agency links while keeping verified results available',async t=>{
  const unsafe={...december,uscis:{family:{source:'https://example.invalid/',chart:'filing',verifiedAt:checkedAt}}};
  const page=await start(t,{sources:{checkedAt,emailEnabled:true,editions:[unsafe]}});
  assert(await page.locator('#signup-button').isDisabled());
  await page.locator('#category-trigger').press('ArrowDown');
  await page.locator('#category-trigger').press('Enter');
  await page.locator('#country').fill('Nepal');
  await page.locator('#path-trigger').click();
  await page.locator('#path-option-1').click();
  await page.locator('#terms').check();
  await page.locator('#lookup-button').click();
  assert.match(await page.locator('#path-source').getAttribute('href'),/^https:\/\/www\.uscis\.gov\//);
});

test('Unsubscribe and deletion stay available when the bulletin data is unavailable',async t=>{
  const actions=[];
  const page=await start(t,{path:'/manage/#preferences/'+'c'.repeat(64),sources:{editions:[]},manage:(route,body)=>{
    actions.push(body.action);
    return route.fulfill({json:{}});
  }});
  assert(await page.locator('#unsubscribe-here').isVisible());
  assert(await page.locator('#prefs [type=submit]').isHidden());
  await page.locator('#remove-all').click();
  await page.locator('#confirm-delete').click();
  await page.getByText(/All subscriptions and queued mail/).waitFor();
  assert.deepEqual(actions,['delete']);
});
