import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchPublication} from '../worker/source.ts';
import {parseUscisGuidance,mergeUscisGuidance,uscisMonthlyLink,bulletinNotes} from '../worker/guidance.ts';
import {retryTime} from '../worker/http.ts';
import {selectionFacts,indexUrl,uscisUrl,type Edition,type Publication} from '../src/lib/bulletin.ts';
import {editionFacts,eventFor} from '../src/lib/changes.ts';
import seed from '../src/data/verified.json' with {type:'json'};

const time='2026-11-28T15:00:00.000Z';
const html='<h2>Adjustment of Status Filing Charts for November 2026</h2><p>For Family-Sponsored Filings:</p><p>For all family-sponsored preference categories, you must use the Final Action Dates chart.</p>'+
  '<p>For Employment-Based Preference Filings:</p><p>For all employment-based preference categories, you must use the Dates for Filing chart.</p>'+
  '<h2>Adjustment of Status Filing Charts for December 2026</h2><p>For Family-Sponsored Filings:</p><p>For all family-sponsored preference categories, you must use the Dates for Filing chart.</p>';
test('USCIS groups and effective months are verified independently; ambiguous exceptions stay unknown',()=>{
  const nov=parseUscisGuidance(html,'2026-11',uscisUrl,time).choices;
  assert.equal(nov.employment?.chart,'filing');assert.equal(nov.family?.chart,'final');
  const dec=parseUscisGuidance(html,'2026-12',uscisUrl,time).choices;
  assert.equal(dec.family?.chart,'filing');assert.equal(dec.employment,undefined);
  assert.deepEqual(parseUscisGuidance(html,'2027-01',uscisUrl,time).choices,{});
  const ambiguity=html.replace('Final Action Dates chart.','Final Action Dates chart except in some cases.');
  assert.equal(parseUscisGuidance(ambiguity,'2026-11',uscisUrl,time).choices.family,undefined);
  assert.equal(uscisMonthlyLink('<a href="/green-card/when-to-file-your-adjustment-of-status-application-for-november-2026">November 2026</a>','2026-11',uscisUrl)?.startsWith('https://www.uscis.gov/'),true);
});
const monthly='https://www.uscis.gov/green-card/when-to-file-your-adjustment-of-status-application-131';
const indexLink=`<li><a href="${new URL(monthly).pathname}">USCIS December 2026 Adjustment of Status Filing Charts</a></li>`;
const generalRule='<p>If the Final Action Dates chart is current or later than the Dates for Filing chart, applicants may file using Final Action Dates.</p>';
const familyRule='<p><em>For Family-Sponsored Filings:</em><br>For all family-sponsored preference categories, you must use the <a href="/bulletin">Dates for Filing chart in the Department of State Visa Bulletin for December 2026</a>.</p>';
const employmentRule='<p><em>For Employment-Based Preference Filings:</em><br>For all employment-based preference categories, you must use the&nbsp;<strong>Dates for Filing</strong> chart in the Department of State Visa Bulletin for December 2026.</p>';
const tablesOnly='<h2>December 2026</h2><table><caption>Dates for Filing for Family-Sponsored Adjustment of Status Applications</caption></table>'+
  '<table><caption>Dates for Filing for Employment-Based Adjustment of Status Applications</caption></table>'+
  '<p>When USCIS determines there are visas available, the Dates for Filing Applications chart may be used. Otherwise, the Application Final Action Dates chart must be used.</p>';
const decemberCheck='2026-12-13T15:00:00.000Z';
const december:Edition=seed.editions[1];
function readDecember(index:string,linked:string,requests:string[]=[]) {
  const previous:Publication={checkedAt:seed.checkedAt,editions:[structuredClone(december)]};
  return fetchPublication(previous,async url=>{
    if(url===indexUrl) throw Error('State unavailable');
    requests.push(url);
    if(url===uscisUrl) return {html:index+indexLink,url};
    if(url===monthly) return {html:linked,url};
    throw Error('Unexpected link');
  },new Date(decemberCheck));
}
test('dated USCIS index decisions take precedence over a link to the selected tables',async()=>{
  const requests:string[]=[];
  const result=await readDecember(generalRule+'<h2>Current Month’s Adjustment of Status Filing Charts</h2>'+familyRule+employmentRule,tablesOnly,requests);
  assert.deepEqual(requests,[uscisUrl]);
  const [edition]=result.editions;
  assert.equal(edition.verifiedAt,seed.checkedAt);
  for(const group of ['family','employment'] as const) {
    assert.deepEqual(edition.uscis?.[group],{chart:'filing',source:uscisUrl,verifiedAt:decemberCheck,currentOrLaterFinal:true});
  }
});
test('an incomplete index announcement preserves the other group without inferring a choice from generic guidance',async()=>{
  const result=await readDecember(familyRule+employmentRule.replace('chart in','chart except in some cases in'),tablesOnly);
  assert.equal(result.editions[0].uscis?.family?.verifiedAt,decemberCheck);
  assert.deepEqual(result.editions[0].uscis?.employment,december.uscis?.employment);
  await assert.rejects(readDecember(generalRule,tablesOnly),/No official source verified/);
  await assert.rejects(readDecember(familyRule+familyRule.replace('Dates for Filing','Final Action Dates'),familyRule),/No official source verified/);
});
test('a dated monthly decision can verify an edition when the index has only a link',async()=>{
  const result=await readDecember(generalRule,employmentRule.replace('Dates for Filing','Final Action Dates'));
  const {uscis}=result.editions[0];
  assert.equal(uscis?.employment?.chart,'final');
  assert.equal(uscis?.employment?.source,monthly);
  assert.equal(uscis?.employment?.verifiedAt,decemberCheck);
  assert.equal(uscis?.employment?.currentOrLaterFinal,true);
  assert.deepEqual(uscis?.family,december.uscis?.family);
});
test('independent source failure preserves official edition and timestamps',async()=>{
  const observed:Publication=structuredClone(seed);
  const after=await fetchPublication(observed,async url=>{
    if(url===indexUrl) throw Error('403');return {html,url};
  },new Date(time));
  assert.equal(after.editions[0].verifiedAt,observed.checkedAt);
  assert.equal(after.editions[0].uscis?.employment?.verifiedAt,time);
  await assert.rejects(fetchPublication(after,async()=>{throw Error('429');},new Date(time)));
  assert.equal(retryTime('300',0,60000),300000);
  assert.equal(retryTime('Sat, 28 Nov 2026 15:00:00 GMT',0,60000),Date.parse(time));
});
test('partial USCIS announcements replace the affected status and preserve other groups and months',async()=>{
  const observed:Publication=structuredClone(seed);
  const originalTime=observed.checkedAt;
  const [nov,dec]=observed.editions;
  for(const edition of [nov,dec]) {
    edition.uscis={family:{source:uscisUrl,chart:'filing',verifiedAt:originalTime}};
    edition.uscisPending={employment:{source:uscisUrl,verifiedAt:originalTime}};
  }
  const nextCheck = async (previous:Publication, guidance:string, when:string) =>
    fetchPublication(previous,async url=>{
      if(url!==uscisUrl) throw Error('State source unavailable');
      return {html:guidance,url};
    },new Date(when));
  const pending='<p>USCIS has not yet announced which chart applies for family-sponsored cases in November 2026.</p>';
  const partial=await nextCheck(observed,pending,time);
  const [updated,untouched]=partial.editions;
  assert.equal(updated.uscis?.family,undefined);
  assert.equal(updated.uscisPending?.family?.verifiedAt,time);
  assert.deepEqual(updated.uscisPending?.employment,nov.uscisPending?.employment);
  assert.deepEqual(untouched.uscis,dec.uscis);
  assert.deepEqual(untouched.uscisPending,dec.uscisPending);
  const family={pref_group:'family',category:'F1',area:'NP',manual:0,path:'adjustment'} as const;
  assert.equal(selectionFacts(updated,family).kind,undefined);
  assert.equal(eventFor(updated,nov,family),'uscis');
  assert.equal(eventFor(updated,nov,{...family,path:'consular'}),undefined);
  const repeated=await nextCheck(partial,pending,'2026-11-28T15:01:00.000Z');
  assert.equal(editionFacts(repeated.editions[0]),editionFacts(updated));
  assert.equal(eventFor(repeated.editions[0],updated,family),undefined);

  const decision='<h2>Filing charts for November 2026</h2><p>For all family-sponsored categories, you must use the Final Action Dates chart.</p>';
  const later=await nextCheck(partial,decision,'2026-11-28T15:02:00.000Z');
  assert.equal(later.editions[0].uscisPending?.family,undefined);
  assert.equal(later.editions[0].uscis?.family?.chart,'final');
  assert.equal(eventFor(later.editions[0],updated,family),'uscis');
  assert.equal(nov.uscis?.family?.chart,'filing');
  assert.deepEqual(parseUscisGuidance(decision+pending,'2026-11',uscisUrl,time),{choices:{},pending:{}});
  const legacy={...nov,uscisPending:{family:{source:uscisUrl,verifiedAt:time}}};
  assert.equal(mergeUscisGuidance(legacy).uscis.family,undefined);
});
test('formatting and verification timestamps do not change bulletin facts',()=>{
  const e:Edition=structuredClone(seed.editions[0]);
  const copy=structuredClone(e);copy.verifiedAt=time;
  copy.employment.final.rows=Object.fromEntries(Object.entries(copy.employment.final.rows).reverse());
  copy.notes![0].text=copy.notes![0].text.replaceAll(' ','  ');
  assert.equal(editionFacts(e),editionFacts(copy));
});
test('verified row exceptions and footnotes reach only applicable selections',()=>{
  const e:Edition=structuredClone(seed.editions[0]);
  e.uscis={family:{source:uscisUrl,verifiedAt:time,chart:'filing',overrides:{F2A:'final'}}};
  const f=selectionFacts(e,{pref_group:'family',category:'F2A',area:'MX',manual:0,path:'adjustment'});
  assert.equal(f.kind,'final');assert.equal(f.cutoff,'22APR26');assert.match(f.notes!.join(' '),/Mexico/);
  assert.deepEqual(bulletinNotes('<p>F2A numbers EXEMPT from the per-country limit cover these dates.</p>')[0].category,'F2A');
  assert.throws(()=>bulletinNotes('<p>* Unknown row exception.</p>'));
  const selected={pref_group:'family',category:'F2A',area:'MX',manual:0,path:'consular'} as const;
  assert.equal(eventFor(e,seed.editions[0],selected),undefined);
});
test('only the standard F2B allocation paragraph is exempt from new-section review',()=>{
  const definition='<p>B.&nbsp; <strong>(F2B)</strong> Unmarried Sons and Daughters (21 years of age or older) of Permanent Residents: 23% of the overall second preference limitation.</p>';
  assert.deepEqual(bulletinNotes(definition),[]);
  assert.throws(()=>bulletinNotes(definition.replace('23%','22%')),/requires review/);
  assert.throws(()=>bulletinNotes('<h2>B. (F2B) RETROGRESSION</h2>'),/requires review/);
});
