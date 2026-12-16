import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { normalizeEmail } from '../src/lib/email-address.ts';
import { temporaryDomain } from '../src/lib/disposable.ts';
import { TERMS_VERSION } from '../src/lib/terms.ts';
import worker from '../worker/index.ts';
import { requestManagement, subscribe } from '../worker/mail.ts';
import { hasMailRoute } from '../worker/mail-domain.ts';
import { database } from './d1.ts';

const signup = {
  month:'2026-12', group:'family', category:'F1', path:'tracking',
  manual:false, area:'NP', acceptedTermsVersion:TERMS_VERSION
};

function setup(t: TestContext) {
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-15T12:00Z')});
  const {db,env} = database();
  t.after(() => db.close());
  const empty = () => {
    for (const table of ['subscriptions','mail','signup_cooldown']) {
      assert.equal(db.prepare('SELECT count(*) n FROM ' + table).get()?.n, 0, table);
    }
  };
  return {db,env,empty};
}

test('the browser and Worker agree on single mailbox syntax and keep plus tags', () => {
  assert.equal(normalizeEmail(' Reader+Tag@School.EDU '), 'reader+tag@school.edu');
  assert.equal(normalizeEmail("a.b+c'd@dept.example.co.uk"), "a.b+c'd@dept.example.co.uk");
  for (const input of [null, [], '', '@domain.com', 'a@localhost', 'a@x.c', 'a@x.123',
    'a@x..com', 'a@-x.com', 'a@x-.com', 'a@b@c.com', 'a@b.com,b@c.com', 'a@b.com\n',
    '.a@b.com', 'a.@b.com', 'a..b@c.com', 'a@'+'b'.repeat(64)+'.com',
    'a'.repeat(64)+'@'+('b'.repeat(63)+'.').repeat(3)+'com']) {
    assert.equal(normalizeEmail(input),undefined);
  }
});

test('disposable providers and subdomains are blocked before storage, DNS or delivery', async t => {
  const {env,empty} = setup(t);
  const fetches=t.mock.method(globalThis,'fetch',async()=>Response.error());
  const pending:Promise<unknown>[]=[];
  const ctx={waitUntil:(p:Promise<unknown>)=>pending.push(p)} as unknown as ExecutionContext;
  for (const domain of ['Mailinator.com','test.mailinator.com','TEMP-MAIL.org','temp-mail.io','tempmail.com',
    '10minutemail.com','guerrillamail.com','mail.tm','yopmail.com']) {
    const response=await worker.fetch(new Request('http://localhost/api/subscribe',{
      method:'POST',headers:{Origin:'http://localhost','Content-Type':'application/json'},
      body:JSON.stringify({...signup,email:'test+alias@'+domain})
    }),env,ctx);
    assert.equal(response.status,422,domain);
  }
  assert.equal(pending.length,0);
  assert.equal(fetches.mock.callCount(),0);
  empty();
  for(const domain of ['gmail.com','outlook.com','proton.me','privaterelay.appleid.com','duck.com',
    'schoolmailinator.com','mailinator.com.example.org','nottempmail.com']) assert(!temporaryDomain(domain),domain);
});

test('a valid mail route allows only a pending signup and the resolver sees just the domain',async t=>{
  const {db,env}=setup(t);
  const calls:string[]=[];
  t.mock.method(globalThis,'fetch',async(url:URL,options:RequestInit)=>{
    calls.push(String(url));
    assert.equal(options.body,undefined);
    assert.equal(options.redirect,'manual');
    return Response.json({Status:0,Answer:[{type:15,data:'10 mx.example.invalid.'}]});
  });
  assert.equal(await subscribe({...signup,email:'test+alerts@Example.Invalid'},env),202);
  assert.deepEqual(calls,['https://cloudflare-dns.com/dns-query?name=example.invalid&type=MX']);
  assert.equal(db.prepare('SELECT confirmed_at FROM subscriptions').get()?.confirmed_at,null);
  assert.equal(db.prepare('SELECT event FROM mail').get()?.event,'confirm');
});

test('nonexistent domains, null MX, and no mail route reject without consuming mail quota', async t=>{
  const {env,empty}=setup(t);
  const answers=[{Status:3},{Status:0,Answer:[{type:15,data:'0 .'}]},{Status:0},{Status:0},{Status:0}];
  t.mock.method(globalThis,'fetch',async()=>Response.json(answers.shift()));
  for(let i=0;i<3;i++) assert.equal(await subscribe({...signup,email:'reader@example.invalid'},env),422);
  assert.equal(answers.length,0);
  empty();
});

test('a missing MX permits a fallback address, including IPv6-only domains',async t=>{
  const queries:string[]=[];
  const answers=[
    [{type:5,data:'mail.example.invalid.'}],[{type:1,data:'192.0.2.1'}],
    [],[],[{type:28,data:'2001:db8::1'}]
  ];
  t.mock.method(globalThis,'fetch',async(url:URL)=>{
    queries.push(url.searchParams.get('type')!);
    return Response.json({Status:0,Answer:answers.shift()});
  });
  assert(await hasMailRoute('example.invalid'));
  assert(await hasMailRoute('example.invalid'));
  assert.deepEqual(queries,['MX','A','MX','A','AAAA']);
});

test('a resolver failure asks the user to retry without marking the address invalid',async t=>{
  const {env,empty}=setup(t);
  const answers=[Response.error(),Response.redirect('https://example.invalid/'),Response.json({Status:2}),Response.json({Status:0,TC:true}),
    Response.json({}),new Response('malformed')];
  t.mock.method(globalThis,'fetch',async()=>{
    const next=answers.shift();
    if(!next) throw new Error('timeout');
    return next;
  });
  for(let i=0;i<7;i++) assert.equal(await subscribe({...signup,email:'reader@example.invalid'},env),503);
  empty();
});

test('a domain later blocked for new signups does not lock existing readers out of recovery',async t=>{
  const {db,env}=setup(t);
  const email='reader@mailinator.com';
  db.prepare(`INSERT INTO subscriptions(email,pref_group,category,area,manual,path,requested_at,confirmed_at,consent_version)
    VALUES(?,'family','F1','NP',0,'tracking',1,2,'legacy')`).run(email);
  assert.equal(await requestManagement({action:'request',email},env),202);
  assert.equal(db.prepare('SELECT event FROM mail').get()?.event,'manage');
});
