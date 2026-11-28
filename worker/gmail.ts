import { connect } from 'cloudflare:sockets';
import type { Env } from './store.ts';

export interface Message { email: string; subject: string; body: string; event: string }
function base64(value: string) {
  return btoa(String.fromCharCode(...new TextEncoder().encode(value)));
}
export async function sendMail(env: Env, message: Message) {
  // The host and TLS mode are fixed. Subscriber inputs are never socket destinations.
  const socket = connect({hostname:'smtp.gmail.com',port:465},{secureTransport:'on',allowHalfOpen:false});
  const timeout = setTimeout(() => { void socket.close().catch(() => {}); },15000);
  const reader = socket.readable.getReader();
  const writer = socket.writable.getWriter();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = '';
  async function expect(code: number) {
    for (;;) {
      const end = buffer.indexOf('\r\n');
      if (end < 0) {
        const part = await reader.read();
        if (part.done || buffer.length > 8192) throw Error('SMTP connection ended');
        buffer += decoder.decode(part.value,{stream:true}); continue;
      }
      const line = buffer.slice(0,end); buffer = buffer.slice(end+2);
      if (Number(line.slice(0,3)) !== code) throw Error('SMTP server rejected command');
      if (line[3] === ' ') return;
      if (line[3] !== '-') throw Error('Unexpected SMTP response');
    }
  }
  async function command(text: string, code: number) {
    await writer.write(encoder.encode(text+'\r\n')); await expect(code);
  }
  try {
    await socket.opened; await expect(220);
    await command('EHLO ' + new URL(env.PUBLIC_ORIGIN!).hostname,250);
    await command('AUTH PLAIN ' + base64('\0'+env.MAIL_FROM+'\0'+env.GMAIL_APP_PASSWORD),235);
    await command('MAIL FROM:<'+env.MAIL_FROM+'>',250);
    await command('RCPT TO:<'+message.email+'>',250);
    await command('DATA',354);
    const digest = await crypto.subtle.digest('SHA-256',encoder.encode(message.event+'\n'+message.body));
    const id = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2,'0')).join('');
    const body = base64(message.body).match(/.{1,76}/g)!.join('\r\n');
    const headers = ['From: Bulletin Watch <'+env.MAIL_FROM+'>','To: <'+message.email+'>','Date: '+new Date().toUTCString(),
      'Message-ID: <'+id+'@'+new URL(env.PUBLIC_ORIGIN!).hostname+'>','Subject: =?UTF-8?B?'+base64(message.subject)+'?=',
      'MIME-Version: 1.0','Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64'];
    await command(headers.join('\r\n')+'\r\n\r\n'+body+'\r\n.',250);
  } finally {
    clearTimeout(timeout); reader.releaseLock(); writer.releaseLock();
    await socket.close().catch(() => {});
  }
}
