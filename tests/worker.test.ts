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
  await deliver(env,async()=>{throw Error('simulated mail outage');});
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
