import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import seed from '../src/data/verified.json' with { type:'json' };
import { monthName, indexUrl, uscisUrl } from '../src/lib/bulletin.ts';
import { TERMS_VERSION } from '../src/lib/terms.ts';
import type { Edition } from '../src/lib/bulletin.ts';
import { discover, parseEdition, fetchPublication } from '../worker/source.ts';
import { stateBrowserReader } from '../worker/state-browser.ts';
import { expandRevision, publish } from '../worker/store.ts';
import type { Env } from '../worker/store.ts';
import type { Outgoing } from '../worker/relay.ts';
import { tokenDigest, confirmationLifetime, managementLifetime, hour } from '../worker/links.ts';
import worker from '../worker/index.ts';
import { deliver, manage, requestManagement, subscribe } from '../worker/mail.ts';

// Synthetic HTML exercises parser failure modes without publishing fixtures.
function fixture(e: Edition) {
  let html = '<h1>Visa Bulletin For '+monthName(e.month)+'</h1>';
  for (const group of ['family','employment'] as const) for (const kind of ['final','filing'] as const) {
    const label = group === 'family' ? 'Family-Sponsored' : 'Employment-based';
    html += '<p>'+(kind === 'final' ? 'Final action dates for '+label+' preference cases' : 'Dates for filing '+label+' visa applications')+'</p>';
    const chart=e[group][kind];
    const rows = [[label,...chart.columns], ...Object.entries(chart.rows).map(([name,cells]) => [name,...cells])];
    html += '<table>'+rows.map(row=>'<tr>'+row.map(value=>'<td>'+value+'</td>').join('')+'</tr>').join('')+'</table>';
  }
  return html;
}
test('official index links roll over the year and the parser rejects incomplete editions',()=>{
  const index = seed.editions.map(e=>'<a href="'+e.source+'">Bulletin</a>').join('');
  assert.equal(discover(index,new Date('2026-11-20T12:00Z')).length,2);
  assert.equal(discover(index,new Date('2026-12-20T12:00Z')).length,1);
  assert.throws(()=>discover(index.replaceAll('travel.state.gov','example.invalid'),new Date('2026-12-20T12:00Z')));
  for (const e of seed.editions) {
    const html=fixture(e);
    const result=parseEdition(html,e.month,e.source);
    assert.deepEqual(JSON.parse(JSON.stringify(result.family)),e.family);
    assert.deepEqual(JSON.parse(JSON.stringify(result.employment)),e.employment);
    assert.throws(()=>parseEdition(html.replace('22JAN21','31FEB24'),e.month,e.source));
    assert.throws(()=>parseEdition(html.replace('F2B','F1'),e.month,e.source));
    assert.throws(()=>parseEdition(html,'2027-01',e.source));
  }
});
function database(lastMigration='9999') {
  const db=new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON');
  for(const name of readdirSync('migrations').filter(name=>name<lastMigration).sort()) db.exec(readFileSync('migrations/'+name,'utf8'));
  function prepare(sql:string, args: any[] = []) {
    const stmt=db.prepare(sql);
    return {
      bind:(...values:any[])=>prepare(sql,values),
      first:(column?:string)=>{const row=stmt.get(...args);return column ? row?.[column] ?? null : row ?? null;},
      all:()=>({results:stmt.all(...args)}),
      run:()=>({meta:stmt.run(...args)})
    };
  }
  const env={ DB:{prepare, batch:(items:any[])=>{
    db.exec('BEGIN');
    try { const result=items.map(i=>i.run()); db.exec('COMMIT'); return result; }
    catch(e) {db.exec('ROLLBACK');throw e;}
  }},MAIL_ENABLED:'true',MAILAPP_URL:'https://script.google.com/macros/s/example/exec',MAILAPP_SECRET:'development fixture only'.repeat(2),PUBLIC_ORIGIN:'https://example.example.workers.dev',OPERATOR_NAME:'Fixture operator',OPERATOR_EMAIL:'operator@fixture.test'} as unknown as Env;
  return {db,env};
}
function testInbox(env:Env) {
  const messages:Outgoing[]=[];
  const flush=()=>deliver(env,async(_,message)=>{messages.push(message);});
  const link=(body:string,action:string)=>{
    const token=new RegExp('/manage/#'+action+'/([a-f0-9]{64})').exec(body)?.[1];
    assert(token,'expected '+action+' link in the test mailbox');
    return token;
  };
  const confirm=async(email:string)=>{
    await flush();
    const message=messages.findLast(item=>item.email===email && item.event==='confirm');
    assert(message,'expected confirmation in the test mailbox');
    const token=link(message.body,'confirm');
    assert.equal((await manage({action:'confirm',token},env)).code,200);
    return token;
  };
  return {messages,flush,link,confirm};
}
const testSelection={month:'2026-11',group:'employment',category:'EB-2',area:'NP',manual:false,path:'adjustment'};
const acceptedSelection={...testSelection,acceptedTermsVersion:TERMS_VERSION};

test('public lookup only supplements a missing previous calendar month with verified archive data',async t=>{
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-20T12:00:00Z')});
  const {db,env}=database();
  t.after(()=>db.close());
  const [november,december]=seed.editions;
  const get=async()=>{
    const response=await worker.fetch(new Request('http://localhost/api/bulletins'),env,{} as ExecutionContext);
    assert.equal(response.status,200);
    return await response.json() as {editions:Edition[];priorEdition?:Edition};
  };
  await publish(env.DB,seed);
  const prepare=t.mock.method(env.DB,'prepare');
  assert.equal('priorEdition' in await get(),false);
  assert(!prepare.mock.calls.some(call=>call.arguments[0].includes('edition_history')));

  await publish(env.DB,{checkedAt:new Date().toISOString(),editions:[december]});
  const result=await get();
  assert.deepEqual(result.editions,[december]);
  assert.deepEqual(result.priorEdition,november);
  const broken=structuredClone(november);
  broken.family.filing.rows.F1[0]='unverified';
  for(const invalid of [JSON.stringify(december),JSON.stringify({...november,verifiedAt:null}),JSON.stringify(broken),'malformed']){
    db.prepare('UPDATE edition_history SET edition=? WHERE month=?').run(invalid,november.month);
    assert.equal('priorEdition' in await get(),false);
  }
  db.exec('DELETE FROM edition_history');
  assert.equal('priorEdition' in await get(),false);
  db.exec('DROP TABLE edition_history');
  assert.deepEqual((await get()).editions,[december]);
});

test('private confirmation links, quota exhaustion and recovery without address disclosure',async t=>{
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-11-28T12:00:00Z')});
  const {env,db}=database();
  await publish(env.DB,seed);
  const inbox=testInbox(env);
  const email='fixture@example.invalid', signup={...acceptedSelection,email};
  assert.equal(await subscribe({...signup,priority:'1980-04-05'},env),400);
  assert.equal(await subscribe(signup,{...env,OPERATOR_NAME:''}),503);
  assert.equal(await subscribe(signup,env),202);
  assert.equal(await subscribe(signup,env),202);
  assert.equal(db.prepare('SELECT count(*) n FROM mail').get()?.n,1);
  await deliver(env,async()=> 'quota');
  await inbox.flush();assert.equal(inbox.messages.length,0);
  t.mock.timers.tick(31*60000);
  await inbox.flush();assert.equal(inbox.messages.length,1);
  const confirmation=inbox.link(inbox.messages[0].body,'confirm');
  assert.match(inbox.messages[0].body,/EB-2 · Nepal · Adjustment of status with USCIS/);
  assert.match(inbox.messages[0].body,/Confirm email alerts.*48 hours/);
  assert(inbox.messages[0].html.includes('/manage/#confirm/' + confirmation));
  assert.match(inbox.messages[0].html,/Confirm email alerts.*48 hours/);
  const stored=db.prepare('SELECT digest,expires_at FROM subscription_links').get()!;
  assert.equal(stored.digest,await tokenDigest(confirmation));
  assert.notEqual(stored.digest,confirmation);
  assert(!db.prepare('PRAGMA table_info(subscriptions)').all().some(c=>c.name==='token'));
  assert(!db.prepare('PRAGMA table_info(mail)').all().some(c=>c.name==='body'));
  assert.equal((await manage({action:'preferences',token:confirmation},env)).code,410);
  assert.equal((await manage({action:'confirm',token:confirmation},env)).code,200);
  assert.equal((await manage({action:'confirm',token:confirmation},env)).code,410);
  assert.equal(db.prepare('SELECT consent_version FROM subscriptions').get()?.consent_version,'alerts-v2');
  assert.equal(await subscribe(signup,env),202);
  await inbox.flush();assert.equal(inbox.messages.length,1);
  t.mock.timers.tick(hour);
  assert.equal(await subscribe(signup,env),202);
  await inbox.flush();
  const recovery=inbox.link(inbox.messages[1].body,'preferences');
  assert(inbox.messages[1].html.includes('/manage/#preferences/' + recovery));
  assert(inbox.messages[1].html.includes('/manage/#unsubscribe/' + recovery));
  assert.match(inbox.messages[1].body,/EB-2 · Nepal · Adjustment of status with USCIS/);
  assert.equal((await manage({action:'preferences',token:recovery},env)).code,200);
  await subscribe({...signup,email:'pending@example.invalid'},env);
  await inbox.flush();
  const pending=inbox.link(inbox.messages.at(-1)!.body,'confirm');
  t.mock.timers.tick(confirmationLifetime+1);
  assert.equal((await manage({action:'confirm',token:pending},env)).code,410);
  t.mock.timers.tick(managementLifetime);
  assert.equal((await manage({action:'unsubscribe',token:recovery},env)).code,410);
  assert.equal(await requestManagement({action:'request',email},env),202);
  assert.equal(await requestManagement({action:'request',email:'unknown@example.invalid'},env),202);
  await inbox.flush();
  const fresh=inbox.link(inbox.messages.at(-1)!.body,'unsubscribe');
  assert.equal((await manage({action:'unsubscribe',token:fresh},env)).code,200);
  db.close();
});

test('fixture inbox receives unchanged month, targeted correction and delayed USCIS update; queued unsubscribe cancels delivery',async t=>{
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-11-28T12:00:00Z')});
  const {db,env}=database();
  const inbox=testInbox(env);
  const initial=structuredClone(seed);
  await publish(env.DB,initial);
  const configs=[['NP','adjustment'],['IN','adjustment'],['NP','consular'],['IN','tracking']];
  for(const [i,[area,path]] of configs.entries()){
    const email='reader'+i+'@example.invalid';
    assert.equal(await subscribe({...acceptedSelection,email,area,path},env),202);
    await inbox.confirm(email);
  }
  const unchanged={...initial,checkedAt:'2026-11-28T12:01:00Z'};
  await publish(env.DB,unchanged);await expandRevision(env);
  assert.equal(db.prepare('SELECT count(*) n FROM revisions').get()?.n,0);
  const jan:Edition={...structuredClone(initial.editions[1]),month:'2027-01'};
  let n=2;
  async function update(edition:Edition){
    const next={checkedAt:'2026-11-28T12:0'+n+++':00Z',editions:[initial.editions[1],edition]};
    await publish(env.DB,next);await publish(env.DB,next);
    await expandRevision(env);await expandRevision(env);
  }
  await update(jan);
  await deliver(env,async()=> 'reserved');
  await inbox.flush();
  assert.equal(inbox.messages.length,4);
  t.mock.timers.tick(31*60000);
  await inbox.flush();await inbox.flush();
  const monthly=inbox.messages.filter(m=>m.event==='revision-1');
  assert.equal(monthly.length,4);
  assert(monthly.every(m=>m.body.includes('neither cutoff moved')));
  const corrected=structuredClone(jan);corrected.employment.final.rows['2nd'][2]='15NOV13';
  await update(corrected);
  await inbox.flush();
  const corrections=inbox.messages.filter(m=>m.event==='revision-2');
  assert.equal(corrections.length,2);
  assert(corrections.every(m=>['reader1@example.invalid','reader3@example.invalid'].includes(m.email)&&m.body.includes('Moved forward 14 days')));
  const choice=structuredClone(corrected);
  choice.uscis={employment:{chart:'filing',source:'https://www.uscis.gov/visabulletininfo',verifiedAt:'2026-11-28T12:04:00Z'}};
  await update(choice);
  const subject=monthly.find(m=>m.email==='reader0@example.invalid')!;
  const unsubscribe=inbox.link(subject.body,'unsubscribe');
  assert.equal(db.prepare("SELECT count(*) n FROM mail WHERE event='revision-3'").get()?.n,2);
  assert.equal((await manage({action:'unsubscribe',token:unsubscribe},env)).code,200);
  await inbox.flush();
  const updates=inbox.messages.filter(m=>m.event==='revision-3');
  assert.equal(updates.length,1);
  assert.equal(updates[0].email,'reader1@example.invalid');
  assert.match(updates[0].html,/Your Filing Chart/);
  assert.match(updates[0].body,/Dates for Filing \[Your Filing Chart\]/);
  assert.match(updates[0].body,/Final Action Dates/);
  assert.equal(db.prepare("SELECT count(*) n FROM subscriptions WHERE email='reader0@example.invalid'").get()?.n,0);
  db.close();
});

test('relisting an archived bulletin creates only alerts for rows corrected since it was last listed',async t=>{
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-11-28T12:00:00Z')});
  const {db,env}=database();
  const [current,upcoming]=seed.editions;
  const withGuidance:Edition={...upcoming,uscis:{employment:{chart:'filing',source:'https://www.uscis.gov/visabulletininfo',verifiedAt:'2026-11-28T12:00:00Z'}}};
  const update=async(editions:Edition[])=>{
    t.mock.timers.tick(60000);
    await publish(env.DB,{checkedAt:new Date().toISOString(),editions});
    await expandRevision(env);
  };
  await update([current]);
  const inbox=testInbox(env);
  for(const area of ['NP','IN']){
    const email=area.toLowerCase()+'@example.invalid';
    assert.equal(await subscribe({...acceptedSelection,area,email},env),202);
    await inbox.confirm(email);
  }
  await update([current,withGuidance]);
  await inbox.flush();
  assert.equal(inbox.messages.filter(m=>m.event==='revision-1').length,2);
  await update([current]);
  // This edition must still be found if it is outside the three newest archive keys.
  for(const month of ['2027-01','2027-02','2027-03']){
    db.prepare('INSERT INTO edition_history VALUES(?,?)').run(month,JSON.stringify({...upcoming,month}));
  }
  await update([current,upcoming]);
  assert.equal(db.prepare('SELECT count(*) n FROM revisions').get()?.n,1);
  const latest=JSON.parse(db.prepare('SELECT payload FROM publication').get()!.payload as string);
  assert.deepEqual(latest.editions[1].uscis,withGuidance.uscis);
  await update([current]);
  const corrected=structuredClone(upcoming);
  corrected.employment.final.rows['2nd'][2]='15NOV13';
  await update([current,corrected]);
  await inbox.flush();
  const affected=inbox.messages.filter(m=>m.event==='revision-2');
  assert.equal(affected.length,1);
  assert.equal(affected[0].email,'in@example.invalid');
  assert.match(affected[0].subject,/Correction/);
  db.close();
});

test('preference edits and complete deletion also clear queued jobs and hashed links',async t=>{
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-11-28T12:00:00Z')});
  const {db,env}=database();await publish(env.DB,seed);
  const inbox=testInbox(env);
  const email='pilot@example.invalid';await subscribe({...acceptedSelection,email},env);
  await inbox.confirm(email);
  t.mock.timers.tick(hour+1);
  await subscribe({...acceptedSelection,email},env);
  await inbox.flush();
  const token=inbox.link(inbox.messages.at(-1)!.body,'preferences');
  db.prepare("INSERT INTO mail (subscriber,event) SELECT id,'revision-999' FROM subscriptions").run();
  assert.equal((await manage({...testSelection,area:'IN',action:'update',token},env)).code,200);
  assert.equal(db.prepare('SELECT area FROM subscriptions').get()?.area,'IN');
  assert.equal(db.prepare('SELECT count(*) n FROM mail WHERE sent_at IS NULL').get()?.n,0);
  t.mock.timers.tick(hour+1);await subscribe({...acceptedSelection,email},env);
  assert.equal((await manage({action:'delete',token},env)).code,200);
  for(const table of ['subscriptions','mail','subscription_links']) assert.equal(db.prepare('SELECT count(*) n FROM '+table).get()?.n,0);
  db.close();
});

test('pilot defaults block public requests and signup status never distinguishes rate-limited addresses',async t=>{
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-11-28T12:00:00Z')});
  const {db,env}=database();await publish(env.DB,seed);
  const origin='https://example.example.workers.dev', local='http://localhost:8787';
  const tasks:Promise<unknown>[]=[];
  const ctx={waitUntil:(task:Promise<unknown>)=>{tasks.push(task);}} as ExecutionContext;
  const post=(signup:unknown)=>worker.fetch(new Request(local+'/api/subscribe',{method:'POST',
    headers:{Origin:local,'Content-Type':'application/json'},body:JSON.stringify(signup)}),env,ctx);
  assert.equal((await worker.fetch(new Request(origin+'/'),env,ctx)).status,503);
  // All relay traffic is mocked for this HTTP-level test.
  t.mock.method(globalThis,'fetch',async()=>Response.json({status:'sent'}));
  const email='confirmed@example.invalid';
  const selection={...testSelection,email};
  assert.equal((await post(selection)).status,400);
  for (const acceptedTermsVersion of [false,true,'','obsolete']) {
    assert.equal((await post({...selection,acceptedTermsVersion})).status,400);
  }
  for (const table of ['subscriptions','signup_cooldown','mail']) {
    assert.equal(db.prepare('SELECT COUNT(*) n FROM '+table).get()?.n,0);
  }
  assert.equal(tasks.length,0);
  assert.equal((await post({...acceptedSelection,email})).status,202);
  const record=db.prepare('SELECT terms_version,requested_at FROM subscriptions').get();
  assert.equal(record?.terms_version,TERMS_VERSION);
  assert.equal(record?.requested_at,Date.now());
  await Promise.all(tasks.splice(0));
  db.prepare('UPDATE subscriptions SET confirmed_at=?').run(Date.now());
  for(let i=0;i<29;i++) assert.equal(await subscribe({...acceptedSelection,email:'limit'+i+'@example.invalid'},env),202);
  const existing=await post({...acceptedSelection,email});
  const limited=await post({...acceptedSelection,email:'new@example.invalid'});
  assert.equal(existing.status,202);assert.equal(limited.status,202);
  assert.equal(await existing.text(),await limited.text());
  await Promise.all(tasks);
  assert.equal(db.prepare('SELECT count(*) n FROM subscriptions').get()?.n,30);
  db.close();
});

test('official requests use validators, respect robots rules and stop on Retry-After',async t=>{
  const {sourceReader}=await import('../worker/http.ts');
  const {db,env}=database();
  const origin='https://travel.state.gov';
  const calls:string[]=[];
  t.mock.method(globalThis,'fetch',async (url:string,init:RequestInit)=>{
    calls.push(url);
    if(url===origin+'/robots.txt') return new Response(null,{status:302,headers:{Location:'/sites/default/files/robots.txt'}});
    if(url.endsWith('/robots.txt')) return new Response('User-agent: *\nDisallow: /private');
    if(url.endsWith('/rate')) return new Response('',{status:429,headers:{'Retry-After':'600'}});
    if(new Headers(init.headers).has('If-None-Match')) return new Response(null,{status:304});
    return new Response('<p>Official page</p>',{headers:{'Content-Type':'text/html','ETag':'"one"'}});
  });
  const read=await sourceReader(env.DB);
  await assert.rejects(read(origin+'/private'));
  assert.equal(calls.length,2);
  const first=await read(origin+'/public');
  const recheck=await sourceReader(env.DB);
  assert.deepEqual(await recheck(origin+'/public'),first);
  await assert.rejects(recheck(origin+'/rate'));
  const count=calls.length;
  await assert.rejects((await sourceReader(env.DB))(origin+'/other'));
  assert.equal(calls.length,count);
  db.close();
});

test('ambiguous sends are held and an expired dispatch lease never resends',async t=>{
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-11-28T12:00:00Z')});
  const {db,env}=database();
  await publish(env.DB,seed);
  await subscribe({...acceptedSelection,email:'unknown@example.invalid'},env);
  let attempts=0;
  await deliver(env,async()=>{attempts++;throw Error('connection dropped after POST');});
  const outcome=db.prepare('SELECT sent_at,delivery_uncertain_at FROM mail').get()!;
  assert(!outcome.sent_at);
  assert(outcome.delivery_uncertain_at);
  await subscribe({...acceptedSelection,email:'interrupted@example.invalid'},env);
  db.prepare("UPDATE mail SET available=?,delivery_started_at=? WHERE delivery_uncertain_at IS NULL").run(Date.now()+300000,Date.now());
  t.mock.timers.tick(300001);
  await deliver(env,async()=>{attempts++;});
  assert.equal(attempts,1);
  assert.equal(db.prepare('SELECT count(*) AS count FROM mail WHERE delivery_uncertain_at IS NOT NULL').get()?.count,2);
  db.close();
});

test('private-link migration keeps legacy confirmed subscriptions and queued revisions, and drops old link bodies',()=>{
  const {db}=database('0008');
  db.prepare("INSERT INTO subscriptions(id,email,pref_group,category,area,manual,path,token,confirmed_at,requested_at) VALUES(7,'legacy@example.invalid','family','F1','NP',0,'tracking',?,2,1)").run('a'.repeat(64));
  db.prepare("INSERT INTO mail(subscriber,event,subject,body) VALUES(7,'revision-1','Old alert','Old raw link')").run();
  db.exec(readFileSync('migrations/0008_private_subscriptions.sql','utf8'));
  db.exec(readFileSync('migrations/0009_terms_acceptance.sql','utf8'));
  assert.equal(db.prepare('SELECT consent_version FROM subscriptions WHERE id=7').get()?.consent_version,'legacy');
  assert.equal(db.prepare('SELECT terms_version FROM subscriptions WHERE id=7').get()?.terms_version,null);
  assert.equal(db.prepare('SELECT event FROM mail WHERE subscriber=7').get()?.event,'revision-1');
  assert.equal(db.prepare('SELECT count(*) n FROM subscription_links').get()?.n,0);
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
  db.prepare('DELETE FROM subscriptions WHERE id=7').run();
  assert.equal(db.prepare('SELECT count(*) n FROM mail').get()?.n,0);
  db.close();
});

function browserFixture(handle:(url:string)=>{status:number;html?:string;finalUrl?:string;retry?:string}) {
  const calls:string[]=[];
  const browser={quickAction:async (action:string,options:BrowserRunContentOptions)=>{
    assert.equal(action,'content');assert.equal(options.cacheTTL,0);
    assert.deepEqual(options.allowResourceTypes,['document']);
    assert.equal(options.setJavaScriptEnabled,false);
    const url=options.url!;
    calls.push(url);
    const page=handle(url);
    return Response.json({success:true,result:page.html??'',meta:{status:page.status,finalUrl:page.finalUrl??url,
      title:'',headers:{'retry-after':page.retry}}},{headers:{'X-Browser-Ms-Used':'425.5'}});
  }} as unknown as BrowserRun;
  return {calls,browser};
}
const browserRules='https://travel.state.gov/robots.txt';
test('identified browser reads official monthly pages, enforces spacing, caches policy and detects corrections',async t=>{
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-11-28T12:00:00Z')});
  const {db,env}=database();
  const pages=structuredClone(seed.editions);
  const index='<h2>Upcoming Visa Bulletin</h2>'+pages.map(e=>'<a href="'+e.source+'">month</a>').join('');
  const {calls,browser}=browserFixture(url=>{
    if(url===browserRules) return {status:404};
    if(url===indexUrl) return {status:200,html:index};
    return {status:200,html:fixture(pages.find(e=>e.source===url)!)};
  });
  const waits:number[]=[];
  async function check() {
    const read=await stateBrowserReader(env.DB,browser,async ms=>{waits.push(ms); t.mock.timers.tick(ms);});
    return fetchPublication(undefined,async url=>{
      if(url===uscisUrl) throw Error('No USCIS decision');
      return read(url);
    });
  }
  const first=await check();
  assert.deepEqual(calls,[browserRules,indexUrl,...pages.map(e=>e.source)]);
  assert.deepEqual(waits,[11000,11000,11000]);
  assert.equal(db.prepare('SELECT used_ms FROM state_browser').get()?.used_ms,4*426);
  assert.equal(first.editions.length,2);
  await publish(env.DB,first);
  t.mock.timers.tick(600000);
  await publish(env.DB,await check());
  assert.equal(db.prepare('SELECT count(*) AS n FROM revisions').get()?.n,0);
  pages[1].employment.final.rows['2nd'][2]='20JAN14';
  t.mock.timers.tick(600000);
  await publish(env.DB,await check());
  assert.equal(db.prepare('SELECT count(*) AS n FROM revisions').get()?.n,1);
  assert.equal(calls.filter(url=>url===browserRules).length,1);
  db.close();
});

test('browser rejects non-government destinations, policies, challenges, unexpected redirects and incomplete editions',async()=>{
  for(const issue of ['disallow','blocked','challenge','redirect','badpolicy','partial','unknown-section']) {
    const {db,env}=database();
    const {calls,browser}=browserFixture(url=>{
      if(url===browserRules) {
        if(issue==='disallow') return {status:200,html:'<pre>User-agent: *\nDisallow: /content/</pre>'};
        if(issue==='blocked') return {status:403};
        if(issue==='badpolicy') return {status:200,html:'<h1>Unavailable</h1>'};
        return {status:404};
      }
      if(issue==='challenge') return {status:200,html:'<title>Attention Required! | Cloudflare</title>'};
      if(issue==='redirect') return {status:200,finalUrl:'https://example.invalid/'};
      if(url===indexUrl) return {status:200,html:'Upcoming Visa Bulletin <a href="'+seed.editions[1].source+'">December</a>'};
      return {status:200,html:issue==='partial'?'<h1>Visa Bulletin for December 2026</h1>':fixture(seed.editions[1])+'<p>* Unrecognized policy change</p>'};
    });
    const read=await stateBrowserReader(env.DB,browser,async()=>{});
    await assert.rejects(read('https://example.invalid/'),/Unsupported/);
    assert.deepEqual(calls,[]);
    const result=await fetchPublication(seed,async url=>url===uscisUrl ?
      {url,html:'<p>For all employment-based cases you must use the Dates for Filing chart in December 2026.</p>'}:read(url),new Date('2026-12-10T12:00:00Z'));
    assert.equal(result.editions[1].verifiedAt,seed.checkedAt);
    assert.equal(result.editions[1].uscis?.employment?.verifiedAt,result.checkedAt);
    assert.equal(calls.length,['blocked','badpolicy','disallow'].includes(issue)?1:['partial','unknown-section'].includes(issue)?3:2);
    db.close();
  }
});

test('browser backs off on rate limits and stops at its daily cap until the next UTC day',async t=>{
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-13T12:00:00Z')});
  const {db,env}=database();
  const {browser,calls}=browserFixture(()=>({status:429,retry:'3600'}));
  const read=async()=> (await stateBrowserReader(env.DB,browser))(indexUrl);
  await assert.rejects(read(),/429/);
  t.mock.timers.tick(600000);
  await assert.rejects(read(),/retry/);
  t.mock.timers.tick(3600000);
  db.exec('UPDATE state_browser SET used_ms=540000');
  await assert.rejects(read(),/daily limit/);
  assert.equal(calls.length,1);
  t.mock.timers.tick(86400000);
  await assert.rejects(read(),/429/);
  assert.equal(calls.length,2);
  assert.equal(db.prepare('SELECT used_ms FROM state_browser').get()?.used_ms,426);
  db.close();
});

test('scheduled checks skip weekends while still delivering confirmations, then resume on Monday',async t=>{
  const sunday=Date.parse('2026-12-13T23:00:00Z');
  t.mock.timers.enable({apis:['Date'],now:sunday});
  const {db,env}=database();
  const current=seed.editions[1];
  const {browser,calls}=browserFixture(url=>url===indexUrl ?
    {status:200,html:'Upcoming Visa Bulletin <a href="'+current.source+'">December</a>'} :
    {status:200,html:fixture(current)});
  Object.assign(env,{BROWSER:browser,PUBLIC_ENABLED:'true',CHECK_STATE:'true',CHECK_USCIS:'true'});
  const requests:string[]=[];
  t.mock.method(globalThis,'fetch',async (url:string)=>{
    requests.push(url);
    if(url===env.MAILAPP_URL) return Response.json({status:'sent'});
    if(url==='https://www.uscis.gov/robots.txt') return new Response('User-agent: *\nDisallow:');
    return new Response('<p>For all employment-based cases you must use the Dates for Filing chart in December 2026.</p>',{headers:{'Content-Type':'text/html'}});
  });
  await publish(env.DB,seed);
  assert.equal(await subscribe({...acceptedSelection,month:current.month,email:'reader@fixture.invalid'},env),202);
  const trigger=()=>worker.scheduled({scheduledTime:Date.now()} as ScheduledController,env);
  await trigger();
  assert.equal(db.prepare('SELECT count(*) AS n FROM source_check').get()?.n,0);
  assert.deepEqual(calls,[]);
  assert.deepEqual(requests,[env.MAILAPP_URL]);
  assert.equal(db.prepare('SELECT sent_at FROM mail').get()?.sent_at,sunday);
  t.mock.timers.tick(6*3600000);
  db.prepare("INSERT INTO state_browser VALUES (1,'2026-12-14',0,0,'',?)").run(Date.now()+3600000);
  t.mock.method(globalThis,'setTimeout',(fn:()=>void,ms:number)=>{t.mock.timers.tick(ms);fn();});
  await trigger();
  assert.equal(db.prepare('SELECT outcome FROM source_check').get()?.outcome,'verified');
  assert.deepEqual(calls,[indexUrl,current.source]);
  assert.equal(requests.at(-1),uscisUrl);
  db.close();
});

test('USCIS policy and chart redirects have a separate request gap and honor longer published delays',async t=>{
  const {sourceReader}=await import('../worker/http.ts');
  const {db,env}=database();
  const start=Date.parse('2026-12-14T12:00:00Z');
  t.mock.timers.enable({apis:['Date'],now:start});
  t.mock.method(globalThis,'setTimeout',(fn:()=>void,ms:number)=>{t.mock.timers.tick(ms);fn();});
  const times:number[]=[];
  t.mock.method(globalThis,'fetch',async(url:string)=>{
    times.push((Date.now()-start)/1000);
    if(url==='https://www.uscis.gov/robots.txt') return new Response(null,{status:302,headers:{Location:'/sites/default/files/robots.txt'}});
    if(url.endsWith('/robots.txt')) return new Response('User-agent: *\nCrawl-delay: 15\n');
    if(url===uscisUrl) return new Response(null,{status:301,headers:{Location:'/filing-charts'}});
    return new Response('Slow down',{status:429,headers:{'Retry-After':'900'}});
  });
  await assert.rejects((await sourceReader(env.DB))(uscisUrl),/429/);
  assert.deepEqual(times,[0,10,25,40]);
  assert.equal(db.prepare('SELECT until_ms FROM host_backoff').get()?.until_ms,Date.now()+900000);
  db.close();
});
