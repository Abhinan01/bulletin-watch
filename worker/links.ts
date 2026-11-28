const encoder = new TextEncoder();
const hex = (bytes:ArrayBuffer) => Array.from(new Uint8Array(bytes), byte=>byte.toString(16).padStart(2,'0')).join('');
export const hour = 3600000;
export const confirmationLifetime = 48*hour;
export const managementLifetime = 90*24*hour;
export const tokenPattern = /^[a-f0-9]{64}$/;

export async function tokenDigest(token:string) {
  return hex(await crypto.subtle.digest('SHA-256',encoder.encode(token)));
}

export async function privateKey(secret:string, purpose:string, value:string) {
  const key=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return hex(await crypto.subtle.sign('HMAC',key,encoder.encode('bulletin-watch/v1/'+purpose+'/'+value)));
}
