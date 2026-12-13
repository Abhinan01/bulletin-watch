import robotsParser from 'robots-parser';
import { indexUrl } from '../src/lib/bulletin.ts';
import { retryTime } from './http.ts';
import type { Reader } from './source.ts';

const origin = 'https://travel.state.gov';
const rulesUrl = origin+'/robots.txt';
const monthly = /^https:\/\/travel\.state\.gov\/content\/travel\/en\/legal\/visa-law0\/visa-bulletin\/\d{4}\/visa-bulletin-for-[a-z]+-\d{4}\.html$/;
const budget = 540_000; // Leave a minute of the free daily allowance for operator checks.
const agents = ['BulletinWatch', 'CloudflareBrowserRendering', '*'];
interface State { day:string; used_ms:number; retry_at:number; robots:string; rules_until:number }

// This reader is private to the scheduled job. It accepts no subscriber or request data.
export async function stateBrowserReader(db:D1Database, browser:BrowserRun,
  wait=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms))):Promise<Reader> {
  const state = await db.prepare('SELECT * FROM state_browser WHERE id=1').first<State>()
    ?? {day:'', used_ms:0, retry_at:0, robots:'', rules_until:0};
  const started=Date.now();
  let lastRequest=0;
  async function render(url:string, delay=11) {
    const remaining = lastRequest ? lastRequest + 1000*delay - Date.now() : 0;
    if (state.retry_at>Date.now()) throw Error('State browser waiting for retry');
    if (Date.now()+Math.max(0,remaining)-started>100_000) throw Error('State crawl delay exceeds check window');
    if (remaining>0) await wait(remaining);
    const day=new Date().toISOString().slice(0,10);
    if(state.day!==day) { state.day=day; state.used_ms=0; }
    if(state.used_ms>=budget) throw Error('State browser daily limit');
    let usage=12_000;
    try {
      // Browser Run signs requests. Only fetch the requested public document.
      const response=await browser.quickAction('content',{
        url, cacheTTL:0, allowResourceTypes:['document'], setJavaScriptEnabled:false,
        allowRequestPattern:['^https://travel\\.state\\.gov/'],
        gotoOptions:{timeout:12_000,waitUntil:'domcontentloaded'}, actionTimeout:3000
      });
      const ms=Number(response.headers.get('X-Browser-Ms-Used'));
      if(Number.isFinite(ms) && ms>0) usage=Math.ceil(ms);
      if(!response.ok) {
        state.retry_at=retryTime(response.headers.get('Retry-After'),Date.now(),response.status===429?3600000:60000);
        throw Error('Browser service HTTP '+response.status);
      }
      const data=await response.json<BrowserRunContentSuccessResponse|BrowserRunErrorResponse>();
      if(!data.success || !data.meta || typeof data.result!=='string') throw Error('Missing browser document');
      const {meta,result}=data;
      const refused=/attention required|access denied|just a moment|request rejected|you have been blocked/i.test(meta.title) ||
        /<title[^>]*>\s*(?:attention required|access denied|just a moment|request rejected)|cf-error-details|cf-challenge-running/i.test(result);
      if(meta.finalUrl && meta.finalUrl!==url || meta.redirectChain?.length) throw Error('Unexpected State redirect');
      if(!refused && url===rulesUrl && [404,410].includes(meta.status)) return '';
      if(refused || meta.status!==200) {
        const retry=Object.entries(meta.headers ?? {}).find(([key])=>key.toLowerCase()==='retry-after')?.[1];
        state.retry_at=retryTime(retry ?? null,Date.now(),refused || meta.status===403 ? 21600000 : 60000);
        throw Error(refused?'State access refused':'State HTTP '+meta.status);
      }
      if(!result || result.length>750000) throw Error('Invalid State document length');
      if(url===rulesUrl) {
        const text=result.replace(/<[^>]*>/g,'').replaceAll('&amp;','&').trim();
        if(!/^user-agent\s*:/im.test(text)) throw Error('Unreadable State crawler policy');
        return text;
      }
      if(url===indexUrl && !/Upcoming Visa Bulletin/i.test(result)) throw Error('Missing upcoming bulletin section');
      return result;
    } finally {
      lastRequest=Date.now();
      state.used_ms+=usage;
      await save();
    }
  }
  async function save() {
    await db.prepare('INSERT OR REPLACE INTO state_browser VALUES (1,?,?,?,?,?)')
      .bind(state.day,state.used_ms,state.retry_at,state.robots,state.rules_until).run();
  }
  return async url=>{
    if(url!==indexUrl && !monthly.test(url)) throw Error('Unsupported State source');
    if(state.rules_until<=Date.now()) {
      state.robots=await render(rulesUrl);
      state.rules_until=Date.now()+3600000;
      await save();
    }
    const rules=robotsParser(rulesUrl,state.robots);
    if(agents.some(agent=>rules.isAllowed(url,agent)===false)) throw Error('State access disallowed');
    const delay=Math.max(11,...agents.map(agent=>rules.getCrawlDelay(agent)??0));
    return {html:await render(url,delay),url};
  };
}
