import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { sendMail } from '../worker/relay.ts';
import type { Env } from '../worker/store.ts';

test('Worker signatures, MailApp quota reserve, confirmation priority and delivery receipts',async t=>{
  const values=new Map([['MAILAPP_SECRET',randomBytes(32).toString('hex')]]);
  const sent:{body:string;htmlBody:string}[]=[];
  let quota=11;
  let loseReceipt=false;
  const relay=runInNewContext(readFileSync('apps-script/Code.gs','utf8')+'\ndoPost',{
    ContentService:{MimeType:{JSON:'json'},createTextOutput:(text:string)=>({setMimeType:()=>text})},
    LockService:{getScriptLock:()=>({tryLock:()=>true,hasLock:()=>true,releaseLock:()=>{}})},
    PropertiesService:{getScriptProperties:()=>({getProperty:(k:string)=>values.get(k),setProperty:(k:string,v:string)=>values.set(k,v),getProperties:()=>Object.fromEntries(values),deleteProperty:(k:string)=>values.delete(k)})},
    Utilities:{Charset:{UTF_8:'utf8'},computeHmacSha256Signature:(p:string,k:string)=>createHmac('sha256',k).update(p).digest(),base64Encode:(b:Buffer)=>b.toString('base64')},
    MailApp:{getRemainingDailyQuota:()=>quota,sendEmail:(m:typeof sent[number])=>{sent.push(m);quota--;if(loseReceipt) throw Error('simulated failure after acceptance');}}
  });
  t.mock.method(globalThis,'fetch',async (_url:string,init:RequestInit)=>new Response(relay({postData:{contents:init.body}})));
  const env={MAILAPP_SECRET:values.get('MAILAPP_SECRET'),MAILAPP_URL:'https://example.invalid'} as Env;
  const job={email:'fixture@example.invalid',event:'revision-1',delivery_key:randomUUID(),subject:'Sample',body:'Text',html:'<p>Text</p>'};
  await assert.rejects(sendMail({...env,MAILAPP_SECRET:'unsigned'},job));
  assert.equal(await sendMail(env,job),'sent');
  assert.equal(await sendMail(env,job),'sent');
  assert.equal(sent.length,1);
  assert.equal(sent[0].htmlBody,job.html);
  assert.equal(sent[0].body,job.body);
  assert.equal(await sendMail(env,{...job,delivery_key:randomUUID()}),'reserved');
  assert.equal(await sendMail(env,{...job,event:'confirm',delivery_key:randomUUID()}),'sent');
  quota=0;
  assert.equal(await sendMail(env,{...job,event:'confirm',delivery_key:randomUUID()}),'quota');
  assert.equal(sent.length,2);
  const expired=JSON.stringify({id:randomUUID(),at:Date.now()-301000,confirmation:true,to:job.email,subject:job.subject,body:job.body,html:job.html});
  const signature=createHmac('sha256',env.MAILAPP_SECRET!).update(expired).digest('base64');
  assert.equal(JSON.parse(relay({postData:{contents:JSON.stringify({payload:expired,signature})}})).status,'invalid');
  quota=20;
  loseReceipt=true;
  const uncertain={...job,delivery_key:randomUUID()};
  assert.equal(await sendMail(env,uncertain),'uncertain');
  loseReceipt=false;
  assert.equal(await sendMail(env,uncertain),'uncertain');
  assert.equal(sent.length,3);

});
