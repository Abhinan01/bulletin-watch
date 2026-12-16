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
    if(url.pathname==='/api/subscribe' && data.subscribe) return data.subscribe(route);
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

test('required markers and errors match each action and follow corrections in either area mode',async t=>{
  const page=await start(t);
  const field=id=>page.locator('#'+id);
  const invalid=()=>page.locator('[aria-invalid=true]').evaluateAll(list=>list.map(node=>node.id));
  const missing=['category-trigger','country','path-trigger','terms'];
  assert.deepEqual(await invalid(),[]);
  assert.equal(await page.locator('#lookup-form .required-mark:visible').count(),5);
  assert.equal(await page.locator('label[for=priority] .required-mark').count(),0);
  assert.equal(await page.locator('label[for=email] .required-mark:visible').count(),1);
  assert.match(await page.locator('label[for=email]').innerText(),/required for alerts only/i);
  await field('lookup-button').tap();
  assert.deepEqual(await invalid(),missing);
  await field('priority').fill('02/30/2024');
  await field('signup-button').tap();
  assert.deepEqual(await invalid(),['category-trigger','country','path-trigger','priority','terms','email']);
  await field('priority').fill('');
  await field('terms').check();
  await field('area-mode').tap();
  assert.deepEqual(await invalid(),['category-trigger','column-trigger','path-trigger','email']);
  assert.equal(await page.locator('#area-label .required-mark:visible').count(),1);
  await page.getByRole('radio',{name:'Employment-based'}).check();
  assert.deepEqual(await invalid(),['category-trigger','column-trigger','path-trigger','email']);
  await field('category-trigger').press('Home');
  await field('category-trigger').press('Enter');
  await field('lookup-button').tap();
  assert.deepEqual(await invalid(),['column-trigger','path-trigger']);
  await field('area-mode').tap();
  await field('country').press('Escape');
  await field('lookup-button').tap();
  assert.deepEqual(await invalid(),['country','path-trigger']);
  assert(await field('country-list').isHidden());
  await field('country').fill('Nep');
  assert.deepEqual(await invalid(),['country','path-trigger']);
  await field('country').fill('Nepal');
  assert.deepEqual(await invalid(),['path-trigger']);
  await field('path-trigger').press('End');
  await field('path-trigger').press('Enter');
  assert.deepEqual(await invalid(),[]);
  await field('lookup-button').tap();
  assert(await field('row-preview').isVisible());
});

test('a domain rejection is inline, a temporary failure permits retry and a corrected address clears the error',async t=>{
  const responses=[422,503,202];
  const page=await start(t,{subscribe:route=>route.fulfill({status:responses.shift(),json:{}})});
  const field=id=>page.locator('#'+id);
  await field('category-trigger').press('Home');
  await field('category-trigger').press('Enter');
  await field('country').fill('Nepal');
  await field('path-trigger').press('End');
  await field('path-trigger').press('Enter');
  await field('terms').check();
  await field('email').fill('user@example.invalid');
  await field('signup-button').tap();
  await page.getByText(/Check the domain after/).waitFor();
  assert(await field('email').evaluate(node=>node===document.activeElement && node.getAttribute('aria-invalid')==='true'));
  await field('email').fill('user+tag@new.example.invalid');
  assert(await field('email-error').isHidden());
  await field('signup-button').tap();
  await page.getByText(/Email signup is unavailable/).waitFor();
  assert(await field('signup-button').isEnabled());
  await field('signup-button').tap();
  await page.getByText(/Check your inbox/).waitFor();
  assert.equal(responses.length,0);
});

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
