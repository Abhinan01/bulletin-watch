import robotsParser from 'robots-parser';
import type { Reader } from './source.ts';

const agent='BulletinWatch';
const origins=['https://travel.state.gov','https://www.uscis.gov'];
interface Cached {url:string;body:string;etag:string|null;modified:string|null;valid_until:number}
export function retryTime(header:string|null,now:number,minimum:number) {
  const until = header && /^\d+$/.test(header) ? now+Number(header)*1000 : Date.parse(header ?? '');
  return Math.max(now+minimum,Number.isFinite(until)?until:0);
}
async function limitedText(response:Response) {
  const reader=response.body?.getReader();
  if (!reader) throw Error('Empty official response');
  const decoder=new TextDecoder();
  let size=0, result='';
  for (;;) {
    const part=await reader.read();
    if(part.done) return result+decoder.decode();
    size+=part.value.length;
    if(size>750000) {await reader.cancel();throw Error('Official page exceeds size limit');}
    result+=decoder.decode(part.value,{stream:true});
  }
}
export async function sourceReader(db:D1Database) {
  const started=Date.now();
  const allowedAfter=new Map<string,number>();
  const lastRequest=new Map<string,number>();
  const backoff=new Map((await db.prepare('SELECT * FROM host_backoff').all<{origin:string;until_ms:number}>()).results.map(r=>[r.origin,r.until_ms]));
  const memo=new Map<string,{html:string;url:string}>();
  async function readUrl(url:string,redirects=0,robots=new URL(url).pathname==='/robots.txt'):Promise<{html:string;url:string}> {
    const address=new URL(url), origin=address.origin;
    if(!origins.includes(origin) || redirects>4 || address.username || address.password) throw Error('Unsupported source redirect');
    if(memo.has(url)) return memo.get(url)!;
    const now=Date.now();
    const old=await db.prepare('SELECT * FROM http_cache WHERE url=?').bind(url).first<Cached>();
    if(old && old.valid_until>now) return {html:old.body,url};
    if((backoff.get(origin) ?? 0)>now) {
      const until=backoff.get(origin)!;
      if(allowedAfter.get(origin)!==until || until-started>90000) throw Error('Source waiting for retry');
      await new Promise(resolve=>setTimeout(resolve,until-now));
    }
    async function defer(until:number) {
      backoff.set(origin,until);
      await db.prepare('INSERT INTO host_backoff VALUES(?,?) ON CONFLICT(origin) DO UPDATE SET until_ms=max(until_ms,excluded.until_ms)').bind(origin,until).run();
    }
    // Include the USCIS policy lookup and its redirect in request spacing.
    // The policy's own delay can increase the minimum once it is known.
    let delay=origin==='https://www.uscis.gov'?10:0;
    if(!robots) {
      const rulesUrl=origin+'/robots.txt';
      const rules=robotsParser(rulesUrl,(await readUrl(rulesUrl)).html);
      if(rules.isAllowed(url,agent)===false) throw Error('Source access disallowed');
      delay=Math.max(delay,rules.getCrawlDelay(agent)??0);
    }
    const prior=lastRequest.get(origin);
    if(prior!==undefined && delay>0) {
      const earliest=prior+delay*1000;
      if(earliest-started>90000) throw Error('Source waiting for retry');
      if(earliest>Date.now()) await new Promise(resolve=>setTimeout(resolve,earliest-Date.now()));
    }
    if(!robots && delay>0) {
      const until=Date.now()+delay*1000;
      allowedAfter.set(origin,until);
      await defer(until);
    }
    const headers=new Headers({'User-Agent':'BulletinWatch/1.0 (+https://bulletin-watch.bulletin-watch.workers.dev/sources/)','Accept':robots?'text/plain':'text/html'});
    if(old?.etag) headers.set('If-None-Match',old.etag);
    if(old?.modified) headers.set('If-Modified-Since',old.modified);
    lastRequest.set(origin,Date.now());
    const response=await fetch(url,{headers,redirect:'manual',signal:AbortSignal.timeout(8000)});
    if([301,302,303,307,308].includes(response.status)) {
      const location=response.headers.get('Location');
      if(!location) throw Error('Incomplete official redirect');
      const target=new URL(location,url);
      if(target.origin!==origin) throw Error('Redirect outside official host');
      const doc=await readUrl(target.href,redirects+1,robots);
      // Cache the policy against its original URL too. The next poll should not
      // fetch a redirect on every check while the resolved rules are fresh.
      if (robots && redirects===0) {
        await db.prepare('INSERT OR REPLACE INTO http_cache SELECT ?,body,NULL,NULL,valid_until FROM http_cache WHERE url=?')
          .bind(url,doc.url).run();
      }
      memo.set(url,doc);
      return doc;
    }
    const absent=robots && [404,410].includes(response.status);
    if(response.status!==304 && !response.ok && !absent) {
      await defer(retryTime(response.headers.get('Retry-After'),Date.now(),response.status===403?21600000:60000));
      throw Error('Official source HTTP '+response.status);
    }
    if(response.status===304 && !old) throw Error('No validated response for 304');
    if(response.ok && !robots && !response.headers.get('Content-Type')?.includes('text/html')) throw Error('Unexpected official document type');
    const html=response.status===304 ? old!.body : absent ? '' : await limitedText(response);
    if(/<title[^>]*>\s*(?:attention required|access denied|just a moment|request rejected)/i.test(html)) throw Error('Official source unavailable');
    if(robots && /^\s*</.test(html)) throw Error('Unreadable crawler policy');
    const etag=response.headers.get('ETag') ?? (response.status===304?old?.etag:null) ?? null;
    const modified=response.headers.get('Last-Modified') ?? (response.status===304?old?.modified:null) ?? null;
    if(robots || html!==old?.body || etag!==old?.etag || modified!==old?.modified) {
      await db.prepare('INSERT OR REPLACE INTO http_cache VALUES(?,?,?,?,?)').bind(url,html,etag,modified,robots?now+3600000:0).run();
    }
    const doc={html,url};memo.set(url,doc);return doc;
  }
  return ((url:string)=>readUrl(url)) satisfies Reader;
}
