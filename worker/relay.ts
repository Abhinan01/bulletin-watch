import type { Env } from './store.ts';
export interface Outgoing { email:string; subject:string; body:string; html:string; event:string; delivery_key:string }
export type RelayResult = 'sent'|'quota'|'reserved'|'retry'|'uncertain';
export type Transport=(env:Env,message:Outgoing)=>Promise<RelayResult|void>;
export async function sendMail(env:Env,job:Outgoing):Promise<RelayResult> {
  const payload=JSON.stringify({id:job.delivery_key,at:Date.now(),confirmation:job.event==='confirm'||job.event==='manage',
    to:job.email,subject:job.subject,body:job.body,html:job.html});
  const encoder=new TextEncoder();
  const key=await crypto.subtle.importKey('raw',encoder.encode(env.MAILAPP_SECRET!),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const digest=await crypto.subtle.sign('HMAC',key,encoder.encode(payload));
  const signature=btoa(String.fromCharCode(...new Uint8Array(digest)));
  let res=await fetch(env.MAILAPP_URL!,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(20000),
    headers:{'Content-Type':'application/json'},body:JSON.stringify({payload,signature})});
  // ContentService returns a one-time GET URL. Never forward the signed POST on a redirect.
  if([302,303].includes(res.status)) {
    const location=new URL(res.headers.get('Location') ?? '');
    if(location.origin!=='https://script.googleusercontent.com') throw Error('Unexpected relay redirect');
    res=await fetch(location.href,{redirect:'manual',signal:AbortSignal.timeout(10000)});
  }
  if(!res.ok) throw Error('MailApp relay unavailable');
  const {status}=await res.json<{status:string}>();
  if(status==='sent' || status==='reserved' || status==='quota' || status==='uncertain') return status;
  if(status==='busy' || status==='retry') return 'retry';
  throw Error('MailApp did not acknowledge delivery');
}
