import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from './d1.ts';
import { indexUrl, uscisUrl } from '../src/lib/bulletin.ts';
import seed from '../src/data/verified.json' with {type:'json'};
import { parseUscisGuidance, uscisMonthlyLink } from '../worker/guidance.ts';
import { discover, fetchPublication } from '../worker/source.ts';
import { sourceReader } from '../worker/http.ts';
import { stateBrowserReader } from '../worker/state-browser.ts';

const now = '2026-11-23T13:00:00Z';
const heading = '<h2>Filing charts for November 2026</h2>';
const family = '<p>For all family-sponsored categories, you must use the Dates for Filing chart.</p>';
const employment = '<p>For all employment-based categories, you must use the Final Action Dates chart.</p>';
const monthly = '/green-card/when-to-file-your-adjustment-of-status-application-123';
const parse = (html:string, month='2026-11') => parseUscisGuidance(html,month,uscisUrl,now).choices;

test('non-visible markup cannot announce a new month or a USCIS decision',()=>{
  const [current,upcoming] = seed.editions;
  const link = (url:string) => '<a href="'+url+'">Bulletin</a>';
  const hidden = (s:string) => '<!--'+s+'--><script>const archived="'+s+'"</script><template>'+s+'</template>';
  assert.deepEqual(discover(link(current.source)+hidden(link(upcoming.source)),new Date(now)).map(r=>r.month),[current.month]);
  assert.deepEqual(parse(heading+hidden(family)),{});
  const malformed='<a href="https://[">Unrelated link</a>';
  assert.equal(uscisMonthlyLink(malformed+'<a href = "'+monthly+'">November 2026</a>','2026-11',uscisUrl),new URL(monthly,uscisUrl).href);
  assert.equal(uscisMonthlyLink(hidden('<a href="'+monthly+'">November 2026</a>'),'2026-11',uscisUrl),undefined);
});

test('a new month heading cannot lend its USCIS choice to the previous month',()=>{
  const html=heading+family+'<h3>December 2026</h3>'+employment;
  assert.equal(parse(html).family?.chart,'filing');
  assert.equal(parse(html).employment,undefined);
  assert.equal(parse(html,'2026-12').employment?.chart,'final');
  assert.deepEqual(parse(heading+'<h3>Filing charts for the upcoming month</h3>'+family),{});
});

test('an explicit USCIS group overrides the preceding heading and conflicting rows are rejected',()=>{
  const html=heading+family+'<p>Employment-based applicants must use the Final Action Dates chart.</p>';
  assert.equal(parse(html).family?.chart,'filing');
  assert.equal(parse(html).employment?.chart,'final');
  const exception=(category:string)=>heading+family.replace('chart.', 'chart except for '+category+' applicants must use the Final Action Dates chart.');
  assert.equal(parse(exception('EB-1')).family,undefined);
  assert.equal(parse(exception('F2A')).family?.overrides?.F2A,'final');
});

test('a failed linked guidance page reports a partial check without erasing another verified month',async()=>{
  const reports:string[]=[];
  const previous=structuredClone(seed);
  const old={chart:'filing' as const,verifiedAt:previous.checkedAt,source:uscisUrl};
  Object.assign(previous.editions[1],{uscis:{employment:old}});
  const result=await fetchPublication(previous,async url=>{
    if(url===indexUrl) throw Error('State offline');
    if(url===uscisUrl) return {url,html:heading+family+'<a href="'+monthly+'">December 2026</a>'};
    throw Error('Official source HTTP 503');
  },new Date(now),(source,reason)=>reports.push(source+' '+reason));
  assert.equal(result.editions[0].uscis?.family?.chart,'filing');
  assert.deepEqual(result.editions[1].uscis?.employment,old);
  assert.deepEqual(reports,['State State offline','USCIS Official source HTTP 503']);
});

test('redirected USCIS crawler rules are reused for an hour and rechecked after expiry',async t=>{
  const {db,env:{DB}}=database();
  t.after(()=>db.close());
  t.mock.timers.enable({apis:['Date'],now:new Date(now)});
  t.mock.method(globalThis,'setTimeout',(cb:()=>void,ms:number)=>{t.mock.timers.tick(ms);cb();});
  const calls:string[]=[];
  t.mock.method(globalThis,'fetch',async(url:string)=>{
    calls.push(url);
    if(url==='https://www.uscis.gov/robots.txt') return new Response(null,{status:302,headers:{Location:'/files/robots.txt'}});
    if(url.endsWith('/robots.txt')) return new Response('User-agent: *\nDisallow: /private');
    return new Response('<h2>Charts</h2>',{headers:{'Content-Type':'text/html'}});
  });
  await (await sourceReader(DB))(uscisUrl);
  assert.equal(calls.length,3);
  t.mock.timers.tick(600000);
  await assert.rejects((await sourceReader(DB))('https://www.uscis.gov/private'),/disallowed/);
  assert.equal(calls.length,3);
  t.mock.timers.tick(3600000);
  await (await sourceReader(DB))(uscisUrl);
  assert.equal(calls.length,6);
});

test('an HTML error at the crawler policy URL cannot be treated as permission to read the next page',async t=>{
  const {db,env:{DB}}=database();
  t.after(()=>db.close());
  const calls:string[]=[];
  t.mock.method(globalThis,'fetch',async(url:string)=>{
    calls.push(url);
    return new Response('<html><body>Service unavailable</body></html>',{headers:{'Content-Type':'text/html'}});
  });
  t.mock.method(globalThis,'setTimeout',(cb:()=>void)=>cb());
  await assert.rejects((await sourceReader(DB))(uscisUrl),/policy/);
  assert.deepEqual(calls,['https://www.uscis.gov/robots.txt']);
});

test('State browser respects mixed-case Retry-After in origin metadata',async t=>{
  t.mock.timers.enable({apis:['Date'],now:new Date(now)});
  const {db,env:{DB}}=database();
  t.after(()=>db.close());
  const browser={quickAction:async()=>Response.json({success:true,result:'',meta:{status:429,headers:{'Retry-After':'7200'}}})} as unknown as BrowserRun;
  await assert.rejects((await stateBrowserReader(DB,browser))(indexUrl),/429/);
  assert.equal(db.prepare('SELECT retry_at FROM state_browser').get()?.retry_at,Date.now()+7200000);
});

test('a category exception cannot become a blanket filing chart for another month',()=>{
  const dated=family.replace('chart.','chart in December 2026.');
  const override='<p>However, F2A must use the Final Action Dates chart.</p>';
  assert.deepEqual(parse(heading+dated+override),{});
  assert.equal(parse(heading+dated+override,'2026-12').family?.overrides?.F2A,'final');
  assert.deepEqual(parse(heading+'<p>For Family-Sponsored Filings:</p>'+override),{});
});

test('a dated USCIS family decision alone does not establish the employment month',()=>{
  const html=family.replace('chart.','chart in December 2026.')+employment;
  assert.equal(parse(html,'2026-12').employment,undefined);
});

test('USCIS links with a conflicting month slug or ambiguous label cannot establish the target month',()=>{
  const dated='/green-card/when-to-file-your-adjustment-of-status-application-for-december-2026';
  const link=(path:string,text:string)=>uscisMonthlyLink('<a href="'+path+'">'+text+'</a>','2026-11',uscisUrl);
  assert.equal(link(dated,'November 2026'),undefined);
  assert.equal(link(monthly,'November 2026 and December 2026'),undefined);
  assert.equal(link(monthly,'November 20260'),undefined);
  assert.equal(link(monthly,'November 2026'),new URL(monthly,uscisUrl).href);
});
