import assert from 'node:assert/strict';
import test from 'node:test';
import { database } from './d1.ts';
import seed from '../src/data/verified.json' with {type:'json'};
import { compareDate, movement, usableEdition, uscisUrl, type Edition } from '../src/lib/bulletin.ts';
import { publicationWrites } from '../src/lib/publication-update.ts';
import { expandRevision, latest, publish } from '../worker/store.ts';
import { renderAlert } from '../src/lib/email.ts';
import worker from '../worker/index.ts';

const [nov,dec]=seed.editions;
const checkedAt='2026-12-14T09:00:00.000Z';
test('overlapping checks compare actual instants even when ISO precisions differ',()=>{
  const next={...seed,checkedAt:'2026-11-28T02:03:25.500Z'};
  assert.equal(publicationWrites(seed,next,seed.checkedAt).length,1);
  assert.deepEqual(publicationWrites(next,seed,seed.checkedAt),[]);
  assert.deepEqual(publicationWrites(seed,{...seed,checkedAt:'invalid'},seed.checkedAt),[]);
});

test('malformed cutoff data never produces invented comparisons',()=>{
  assert.equal(compareDate('31FEB26','2026-01-01'),'');
  assert.equal(movement('31FEB26','01JAN26'),'Comparison unavailable');
  assert.equal(movement('C','invalid'),'Comparison unavailable');
  assert.equal(movement('invalid','invalid'),'Comparison unavailable');
});

test('invalid archived comparisons cannot block an unchanged poll or contaminate a correction',async t=>{
  const {db,env}=database();
  t.after(()=>db.close());
  const current={checkedAt:seed.checkedAt,editions:[dec]};
  await publish(env.DB,current);
  db.prepare('INSERT INTO edition_history VALUES(?,?)').run(nov.month,'bad json');
  await publish(env.DB,{...current,checkedAt});
  assert.equal((await latest(env.DB)).checkedAt,checkedAt);
  assert.equal(db.prepare('SELECT count(*) n FROM revisions').get()?.n,0);
  const invalid=structuredClone(nov);
  invalid.family.final.rows.F1[0]='31FEB24';
  db.prepare('UPDATE edition_history SET edition=?').run(JSON.stringify(invalid));
  const corrected=structuredClone(dec);
  corrected.family.final.rows.F1[0]='31MAR21';
  await publish(env.DB,{checkedAt:'2026-12-14T09:30:00Z',editions:[corrected]});
  assert.equal(db.prepare('SELECT prior_month FROM revisions').get()?.prior_month,null);
});

test('same-month concurrent polls publish once and stale results cannot overwrite the winner',async t=>{
  const {db,env}=database();
  t.after(()=>db.close());
  await publish(env.DB,seed);
  const corrected=structuredClone(seed);
  corrected.editions[1].family.final.rows.F1[0]='31MAR21';
  corrected.checkedAt=checkedAt;
  await Promise.all([publish(env.DB,corrected,seed),publish(env.DB,corrected,seed)]);
  await publish(env.DB,{...seed,checkedAt:'2026-12-14T08:00:00Z'},seed);
  assert.equal(db.prepare('SELECT count(*) n FROM revisions').get()?.n,1);
  assert.equal((await latest(env.DB)).checkedAt,checkedAt);
});

test('concurrent first checks establish a single baseline without alerting subscribers',async t=>{
  const {db,env}=database();
  t.after(()=>db.close());
  const observed=await latest(env.DB);
  const first={checkedAt,editions:[dec]};
  await Promise.all([publish(env.DB,first,observed),publish(env.DB,first,observed)]);
  assert.equal((await latest(env.DB)).checkedAt,checkedAt);
  assert.equal(db.prepare('SELECT count(*) n FROM revisions').get()?.n,0);
});

test('overlapping job batches enqueue each eligible selection once with bounded SQL work',async t=>{
  const {db,env}=database();
  t.after(()=>db.close());
  await publish(env.DB,{checkedAt:seed.checkedAt,editions:[nov]});
  const insert=db.prepare("INSERT INTO subscriptions(email,pref_group,category,area,manual,path,confirmed_at,requested_at,changed_at,consent_version) VALUES(?,'family','F1','NP',0,'tracking',?,1,?,'test')");
  for(let i=0;i<47;i++) insert.run('fixture'+i+'@example.invalid',i===0?null:1,i===1?Date.now()+600000:0);
  await publish(env.DB,{checkedAt,editions:[nov,dec]});
  const batch=t.mock.method(env.DB,'batch');
  for(let i=0;i<3;i++) await Promise.all([expandRevision(env),expandRevision(env)]);
  assert.equal(db.prepare('SELECT count(*) n FROM mail').get()?.n,45);
  assert.equal(db.prepare('SELECT done FROM revisions').get()?.done,1);
  assert(batch.mock.calls.every(call=>call.arguments[0].length<=2));
});

test('HTTP API checks JSON media types exactly and measures bytes even without a length header',async t=>{
  const {db,env}=database();
  t.after(()=>db.close());
  const send=(type:string,body:string)=>worker.fetch(new Request('http://localhost/api/manage',{
    method:'POST',headers:{Origin:'http://localhost','Content-Type':type},body
  }),env,{} as ExecutionContext);
  assert.equal((await send('application/jsonp','{}')).status,415);
  assert.equal((await send('Application/JSON; charset=UTF-8','{}')).status,400);
  assert.equal((await send('application/json',JSON.stringify('é'.repeat(1024)))).status,413);
});

test('a comparison never labels an unrelated bulletin as the preceding month',()=>{
  const prior={...nov,month:'2026-10'};
  const alert=renderAlert({edition:dec,prior,selection:{pref_group:'family',category:'F1',area:'NP',manual:0,path:'tracking'},checkedAt,origin:'https://example.invalid',token:'sample'})!;
  assert.match(alert.body,/could not verify the previous month/);
  assert.doesNotMatch(alert.html,/November 2026|Previous bulletin/);
});

test('reject incomplete or unsafe snapshots without throwing',()=>{
  assert(usableEdition(dec));
  for(const data of [{source:123},{month:'2026-00'},{verifiedAt:'invalid'},{uscis:{family:{chart:'unknown',source:'https://www.uscis.gov/test',verifiedAt:checkedAt}}},
    {uscisPending:{family:{source:'https://example.invalid/',verifiedAt:checkedAt}}},{notes:[{category:'F1',text:42}]}]){
    assert.equal(usableEdition({...dec,...data} as Edition),false);
  }
});

test('missing categories, ambiguous columns and missing fallback columns are not usable charts',()=>{
  const missing:Edition=structuredClone(dec);
  delete missing.family.final.rows.F1;
  assert.equal(usableEdition(missing),false);
  const duplicate=structuredClone(dec);
  duplicate.employment.filing.columns[1]=duplicate.employment.filing.columns[2].toLowerCase();
  assert.equal(usableEdition(duplicate),false);
  const fallback=structuredClone(dec);
  fallback.family.filing.columns[0]='Nepal';
  assert.equal(usableEdition(fallback),false);
});

test('delayed USCIS decisions compare against the archived month without reading history on idle checks',async t=>{
  const {db,env}=database();
  t.after(()=>db.close());
  await publish(env.DB,seed);
  await publish(env.DB,{editions:[dec],checkedAt:'2026-12-01T05:00:00Z'});
  const prepare=t.mock.method(env.DB,'prepare');
  await publish(env.DB,{editions:[dec],checkedAt:'2026-12-01T05:30:00Z'});
  assert(!prepare.mock.calls.some(call=>/edition_history|subscriptions|revisions|INSERT OR IGNORE INTO publication/.test(call.arguments[0])));
  const updated:Edition={...dec,uscis:{employment:{chart:'filing',source:uscisUrl,verifiedAt:checkedAt}}};
  await publish(env.DB,{checkedAt,editions:[updated]});
  const prior=db.prepare('SELECT prior_month FROM revisions').get()?.prior_month;
  assert.equal(typeof prior,'string');
  assert.equal(JSON.parse(prior as string).month,nov.month);
});
