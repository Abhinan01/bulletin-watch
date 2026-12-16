import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import seed from '../src/data/verified.json' with {type:'json'};
import { TERMS_VERSION } from '../src/lib/terms.ts';
import { database, fixtureMailDns } from './d1.ts';
import { deliver, manage, requestManagement, subscribe } from '../worker/mail.ts';
import { hour, tokenDigest } from '../worker/links.ts';
import worker from '../worker/index.ts';

const choice={month:'2026-12',group:'employment',category:'EB-2',area:'NP',manual:false,path:'adjustment'};
const email='reader+alerts@example.invalid';
const signup={...choice,email,acceptedTermsVersion:TERMS_VERSION};

function setup(t:TestContext) {
  fixtureMailDns(t);
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-14T12:00Z')});
  const {db,env}=database();
  t.after(()=>db.close());
  return {db,env};
}

async function alerts(t:TestContext) {
  const {db,env}=setup(t);
  assert.equal(await subscribe(signup,env),202);
  db.prepare('UPDATE subscriptions SET confirmed_at=?').run(Date.now());
  db.exec('DELETE FROM mail');
  const token='b'.repeat(64);
  db.prepare("INSERT INTO subscription_links VALUES(?,1,'manage',?)").run(await tokenDigest(token),Date.now()+hour);
  const original=seed.editions[1];
  const corrected=structuredClone(original);
  corrected.employment.filing.rows['2nd'][0]='01JAN22';
  const revision=db.prepare('INSERT INTO revisions(month,edition,previous,created) VALUES(?,?,?,?)');
  revision.run(original.month,JSON.stringify(original),null,Date.now());
  revision.run(original.month,JSON.stringify(corrected),JSON.stringify(original),Date.now()+1);
  db.exec("INSERT INTO mail (subscriber,event) VALUES(1,'revision-1'),(1,'revision-2')");
  return {db,env,token};
}

test('saving unchanged preferences preserves queued alerts and revision eligibility',async t=>{
  const {db,env,token}=await alerts(t);
  t.mock.timers.tick(10);
  assert.equal((await manage({action:'update',token,...choice},env)).code,200);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM mail').get()?.n,2);
  assert.equal(db.prepare('SELECT changed_at FROM subscriptions').get()?.changed_at,0);
  assert.equal((await manage({action:'update',token,...choice,area:'IN'},env)).code,200);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM mail').get()?.n,0);
  assert.equal(db.prepare('SELECT changed_at FROM subscriptions').get()?.changed_at,Date.now());
});

test('a correction cannot overtake an earlier bulletin during a retry, even across overlapping dispatches',async t=>{
  const {env}=await alerts(t);
  const attempts:string[]=[];
  await deliver(env,async(_,message)=>{attempts.push(message.event);return 'retry';});
  assert.deepEqual(attempts,['revision-1']);
  // Other recipients should still receive their confirmations during the retry delay.
  await subscribe({...signup,email:'second@example.invalid'},env);
  const sent:string[]=[];
  const flush=()=>deliver(env,async(_,message)=>{sent.push(message.event);});
  await Promise.all([flush(),flush()]);
  assert.deepEqual(sent,['confirm']);
  t.mock.timers.tick(3*60000);
  await Promise.all([flush(),flush()]);
  await flush();
  assert.deepEqual(sent,['confirm','revision-1','revision-2']);
});

test('an interruption before the relay call releases the job after its lease instead of losing mail',async t=>{
  const {env,db}=setup(t);
  await subscribe(signup,env);
  const sent:string[]=[];
  db.exec("CREATE TRIGGER reject_link BEFORE INSERT ON subscription_links BEGIN SELECT RAISE(ABORT,'storage interrupted'); END");
  const flush=()=>deliver(env,async(_,message)=>{sent.push(message.event);});
  await assert.rejects(flush(),/storage interrupted/);
  assert.equal(sent.length,0);
  db.exec('DROP TRIGGER reject_link');
  t.mock.timers.tick(300001);
  await flush();
  assert.deepEqual(sent,['confirm']);
  assert.equal(db.prepare('SELECT delivery_uncertain_at FROM mail').get()?.delivery_uncertain_at,null);
});

test('malformed mailboxes never consume quota or create pending subscriptions',async t=>{
  const {db,env}=setup(t);
  for (const invalid of ['name@domain..invalid','reader..test@example.invalid','reader@-example.invalid',
    'r\u0000eader@example.invalid','user:demo@example.invalid','a'.repeat(65)+'@example.invalid']) {
    assert.equal(await subscribe({...signup,email:invalid},env),400);
    assert.equal(await requestManagement({action:'request',email:invalid},env),400);
  }
  for(const table of ['mail','subscriptions','signup_cooldown']) assert.equal(db.prepare('SELECT COUNT(*) AS n FROM '+table).get()?.n,0);
  assert.equal(await subscribe(signup,env),202);
});

test('a duplicate preference change rolls back cancellation of valid queued alerts',async t=>{
  const {db,env,token}=await alerts(t);
  t.mock.timers.tick(hour);
  await subscribe({...signup,area:'IN'},env);
  db.prepare('UPDATE subscriptions SET confirmed_at=? WHERE area=?').run(Date.now(),'IN');
  // The old link just expired. A valid replacement may not create duplicates.
  assert.equal((await manage({action:'update',token,...choice,area:'IN'},env)).code,410);
  db.prepare('UPDATE subscription_links SET expires_at=?').run(Date.now()+hour);
  assert.equal((await manage({action:'update',token,...choice,area:'IN'},env)).code,409);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM mail WHERE subscriber=1').get()?.n,2);
  assert.equal(db.prepare('SELECT area FROM subscriptions WHERE id=1').get()?.area,'NP');
});

test('an unsubscribe during rendering cancels dispatch and drops its new management link',async t=>{
  const {db,env}=await alerts(t);
  // Remove the owner at the last point before dispatch to model a simultaneous unsubscribe.
  db.exec('CREATE TRIGGER remove_owner AFTER INSERT ON subscription_links BEGIN DELETE FROM subscriptions WHERE id=NEW.subscriber; END');
  let calls=0;
  await deliver(env,async()=>{calls++;});
  assert.equal(calls,0);
  for(const table of ['mail','subscriptions','subscription_links']) {
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM '+table).get()?.n,0);
  }
});

test('a quota pause leaves management and confirmation links available and does not duplicate a receipt',async t=>{
  const {env,token}=await alerts(t);
  const queued:string[]=[];
  await deliver(env,async(_,message)=>{queued.push(message.delivery_key);return 'reserved';});
  await subscribe({...signup,email:'other@example.invalid'},env);
  const delivered:string[]=[];
  await deliver(env,async(_,message)=>{delivered.push(message.event);});
  assert.deepEqual(delivered,['confirm']);
  assert.equal((await manage({action:'preferences',token},env)).code,200);
  t.mock.timers.tick(30*60000);
  await deliver(env,async(_,message)=>{delivered.push(message.event);queued.push(message.delivery_key);});
  assert.deepEqual(delivered,['confirm','revision-1']);
  assert.equal(queued[0],queued[1]);
});

test('a signup only dispatches its own message and duplicate or unmatched requests leave the queue alone',async t=>{
  const {env}=await alerts(t);
  const jobs:Promise<unknown>[]=[];
  const sent:string[]=[];
  const ctx={waitUntil:(task:Promise<unknown>)=>jobs.push(task)} as unknown as ExecutionContext;
  t.mock.method(globalThis,'fetch',async (_url:string,init:RequestInit)=>{
    const envelope=JSON.parse(init.body as string);
    sent.push(JSON.parse(envelope.payload).to);
    return Response.json({status:'sent'});
  });
  const post=async(path:string,body:unknown)=>{
    const response=await worker.fetch(new Request('http://localhost/api/'+path,{
      method:'POST',headers:{Origin:'http://localhost','Content-Type':'application/json'},body:JSON.stringify(body)
    }),env,ctx);
    assert.equal(response.status,202);
    await Promise.all(jobs.splice(0));
  };
  await post('manage',{action:'request',email:'unknown@example.invalid'});
  assert.equal(sent.length,0);
  const second={...signup,email:'second@example.invalid'};
  await post('subscribe',second);
  await post('subscribe',second);
  assert.deepEqual(sent,[second.email]);
  t.mock.timers.tick(hour);
  await post('subscribe',second);
  await post('manage',{action:'request',email});
  assert.deepEqual(sent,[second.email,second.email,email]);
  await deliver(env,async(_,job)=>{sent.push(job.event);});
  assert.equal(sent.at(-1),'revision-1');
});

test('a failed revision scan cannot prevent delivery of previously queued confirmations',async t=>{
  const {db,env}=setup(t);
  env.PUBLIC_ENABLED='true';
  await subscribe(signup,env);
  // Simulate a D1 failure isolated to the revision table.
  db.exec('ALTER TABLE revisions RENAME TO inaccessible_revisions');
  const attempts:string[]=[];
  t.mock.method(globalThis,'fetch',async(url:string)=>{
    attempts.push(url);
    return Response.json({status:'sent'});
  });
  await assert.rejects(worker.scheduled({scheduledTime:Date.now()} as ScheduledController,env),/revisions/);
  assert.deepEqual(attempts,[env.MAILAPP_URL]);
  assert.equal(db.prepare('SELECT sent_at FROM mail').get()?.sent_at,Date.now());
});

test('a source lease failure still expands earlier revisions and dispatches them',async t=>{
  const {db,env}=await alerts(t);
  Object.assign(env,{PUBLIC_ENABLED:'true', CHECK_STATE:'true'});
  db.exec('DELETE FROM mail; ALTER TABLE source_check RENAME TO inaccessible_source_check');
  const requests:string[]=[];
  t.mock.method(globalThis,'fetch',async(url:string)=>{
    requests.push(url);
    return Response.json({status:'sent'});
  });
  await assert.rejects(worker.scheduled({scheduledTime:Date.now()} as ScheduledController,env),/source_check/);
  assert.deepEqual(requests,[env.MAILAPP_URL]);
  assert.equal(db.prepare('SELECT sent_at FROM mail WHERE event=?').get('revision-1')?.sent_at,Date.now());
});
