import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import seed from '../src/data/verified.json' with { type:'json' };
import { monthName } from '../src/lib/bulletin.ts';
import type { Edition } from '../src/lib/bulletin.ts';
import { discover, parseEdition } from '../worker/source.ts';
import { expandRevision, publish } from '../worker/store.ts';
import type { Env } from '../worker/store.ts';
import { deliver, manage, subscribe } from '../worker/mail.ts';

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
function database() {
  const db=new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON');
  for(const name of readdirSync('migrations').sort()) db.exec(readFileSync('migrations/'+name,'utf8'));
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
  }},MAIL_ENABLED:'true',MAILAPP_URL:'https://script.google.com/macros/s/example/exec',MAILAPP_SECRET:'development fixture only'.repeat(2),PUBLIC_ORIGIN:'https://example.example.workers.dev'} as unknown as Env;
  return {db,env};
}
test('confirmation, unchanged monthly alerts, corrections, retries, quota and unsubscribe',async(t)=>{
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-11-28T12:00:00Z')});
  const {env,db}=database();
  await publish(env.DB,seed);
  const sub={month:'2026-11',email:'fixture@example.invalid',group:'family',category:'F1',area:'NP',manual:false,path:'tracking'};
  assert.equal(await subscribe({...sub,priority:'1980-04-05'},env),400);
  assert.equal(await subscribe(sub,{...env,MAILAPP_SECRET:undefined}),503);
  assert.equal(await subscribe(sub,env),202);
  assert.equal(await subscribe(sub,env),202);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM mail').get()?.n,1);
  const token=db.prepare('SELECT token FROM subscriptions').get()!.token as string;
  const sent:string[]=[];
  const transport=async (_env:Env,job:{body:string})=>{sent.push(job.body);};
  await deliver(env,transport);
  assert.equal(sent.length,1);
  assert.equal(await manage({action:'confirm',token},env),200);
  // A newly published month must enqueue mail even when its dates are identical.
  const next=structuredClone(seed.editions[1]);
  next.month='2027-01'; next.source=next.source.replace('december-2026','january-2027');
  await publish(env.DB,{checkedAt:'2026-12-15T18:00:00Z',editions:[seed.editions[1],next]});
  await expandRevision(env);
  await deliver(env,async()=> 'retry');
  await deliver(env,transport); assert.equal(sent.length,1);
  t.mock.timers.tick(16*60000); await deliver(env,transport);
  assert.match(sent[1],/January 2027/); assert.match(sent[1],/1 February 2021/); assert.match(sent[1],/earlier/);
  const other=structuredClone(next);other.family.final.rows.F4[0]='01JAN15';
  await publish(env.DB,{checkedAt:'2026-12-16T18:00:00Z',editions:[seed.editions[1],other]});
  await expandRevision(env); await deliver(env,transport); assert.equal(sent.length,2);
  const changed=structuredClone(other);changed.family.final.rows.F1[0]='01JAN20';
  await publish(env.DB,{checkedAt:'2026-12-17T18:00:00Z',editions:[seed.editions[1],changed]});
  await expandRevision(env); await expandRevision(env);
  await deliver(env,async()=> 'reserved');
  await deliver(env,transport); assert.equal(sent.length,2);
  t.mock.timers.tick(86400000);await deliver(env,transport);
  assert.match(sent[2],/correction/i); assert.match(sent[2],/1 January 2020/);
  assert.equal(await manage({action:'unsubscribe',token},env),200);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM mail').get()?.n,0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM subscriptions').get()?.n,0);
  db.close();
});
test('revision fanout is idempotent and isolates country corrections and later USCIS choices',async t=>{
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-11-28T12:00:00Z')});
  const {db,env}=database();
  const initial=structuredClone(seed);
  await publish(env.DB,initial);
  assert.equal(db.prepare('SELECT count(*) n FROM revisions').get()?.n,0);
  const base={month:'2026-11',group:'employment',category:'EB-2',manual:false};
  const configs=[['NP','adjustment'],['IN','adjustment'],['NP','consular'],['IN','tracking']];
  for(const [i,[area,path]] of configs.entries()){
    const email='reader'+i+'@example.invalid';
    assert.equal(await subscribe({...base,email,area,path},env),202);
    const token=db.prepare('SELECT token FROM subscriptions WHERE email=?').get(email)!.token;
    await manage({action:'confirm',token},env);
  }
  await deliver(env,async()=>{});await deliver(env,async()=>{});
  const unchanged={...initial,checkedAt:'2026-11-28T12:01:00Z'};
  await publish(env.DB,unchanged);await expandRevision(env);
  assert.equal(db.prepare('SELECT count(*) n FROM revisions').get()?.n,0);
  const jan:Edition={...structuredClone(initial.editions[1]),month:'2027-01'};
  let n=2;
  async function update(e:Edition){
    const p={checkedAt:'2026-11-28T12:0'+n+++':00Z',editions:[initial.editions[1],e]};
    await publish(env.DB,p);await publish(env.DB,p);
    await expandRevision(env);await expandRevision(env);
  }
  await update(jan);
  const queued=(event:string)=>db.prepare("SELECT s.area,s.path,m.body,m.html FROM mail m JOIN subscriptions s ON m.subscriber=s.id WHERE m.event=?").all(event);
  assert.equal(queued('revision-1').length,4);
  assert.match(String(queued('revision-1')[0].body),/neither cutoff moved/);
  const corrected=structuredClone(jan);corrected.employment.final.rows['2nd'][2]='15NOV13';
  await update(corrected);assert.equal(queued('revision-2').length,2);
  assert(queued('revision-2').every(r=>r.area==='IN' && String(r.body).includes('Moved forward 14 days')));
  const choice=structuredClone(corrected);
  choice.uscis={employment:{chart:'filing',source:'https://www.uscis.gov/visabulletininfo',verifiedAt:'2026-11-28T12:04:00Z'}};
  await update(choice);assert.equal(queued('revision-3').length,2);
  assert(queued('revision-3').every(r=>r.path==='adjustment' && String(r.html).includes('Your category cutoff:') && String(r.body).includes('Final Action Dates')));
  const token=db.prepare('SELECT token FROM subscriptions WHERE area=? AND path=?').get('NP','adjustment')!.token;
  await manage({action:'unsubscribe',token},env);
  assert.equal(queued('revision-3').length,1);
  const delivered:string[]=[];
  for(let i=0;i<3;i++) await deliver(env,async(_,job)=>{delivered.push(job.email);});
  assert(!delivered.includes('reader0@example.invalid'));
  db.close();
});
test('preference changes discard old queued selections; deletion covers all rows for the confirmed address',async t=>{
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-11-28T12:00:00Z')});
  const {db,env}=database();await publish(env.DB,seed);
  const pref={month:'2026-11',group:'employment',category:'EB-2',area:'NP',manual:false,path:'adjustment'};
  const email='pilot@example.invalid';await subscribe({...pref,email},env);
  const token=db.prepare('SELECT token FROM subscriptions').get()!.token;
  await manage({action:'confirm',token},env);
  assert.equal(await manage({...pref,area:'IN',action:'update',token},env),200);
  assert.equal(db.prepare('SELECT area FROM subscriptions').get()?.area,'IN');
  t.mock.timers.tick(3600001);await subscribe({...pref,email},env);
  assert.equal(await manage({action:'delete',token},env),200);
  assert.equal(db.prepare('SELECT count(*) n FROM subscriptions').get()?.n,0);
  db.close();
});

test('official requests use validators, respect robots rules and stop on Retry-After',async t=>{
  const {sourceReader}=await import('../worker/http.ts');
  const {db,env}=database();
  const origin='https://travel.state.gov';
  const calls:string[]=[];
  t.mock.method(globalThis,'fetch',async (url:string,init:RequestInit)=>{
    calls.push(url);
    if(url.endsWith('/robots.txt')) return new Response('User-agent: *\nDisallow: /private');
    if(url.endsWith('/rate')) return new Response('',{status:429,headers:{'Retry-After':'600'}});
    if(new Headers(init.headers).has('If-None-Match')) return new Response(null,{status:304});
    return new Response('<p>Official page</p>',{headers:{'Content-Type':'text/html','ETag':'"one"'}});
  });
  const read=await sourceReader(env.DB);
  await assert.rejects(read(origin+'/private'));
  assert.equal(calls.length,1);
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
  const selection={month:'2026-11',group:'employment',category:'EB-2',area:'NP',manual:false,path:'adjustment'};
  await subscribe({...selection,email:'unknown@example.invalid'},env);
  let attempts=0;
  await deliver(env,async()=>{attempts++;throw Error('connection dropped after POST');});
  const outcome=db.prepare('SELECT sent_at,body,delivery_uncertain_at FROM mail').get()!;
  assert.equal(outcome.body,'');
  assert(!outcome.sent_at);
  assert(outcome.delivery_uncertain_at);
  await subscribe({...selection,email:'interrupted@example.invalid'},env);
  db.prepare("UPDATE mail SET available=?,delivery_started_at=? WHERE delivery_uncertain_at IS NULL").run(Date.now()+300000,Date.now());
  t.mock.timers.tick(300001);
  await deliver(env,async()=>{attempts++;});
  assert.equal(attempts,1);
  assert.equal(db.prepare('SELECT count(*) AS count FROM mail WHERE delivery_uncertain_at IS NOT NULL').get()?.count,2);
  db.close();
});
