import test from 'node:test';
import assert from 'node:assert/strict';
import seed from '../src/data/verified.json' with {type:'json'};
import {renderAlert} from '../src/lib/email.ts';
import {uscisUrl, type Edition, type Selection} from '../src/lib/bulletin.ts';
import {parseUscisGuidance} from '../worker/guidance.ts';

const [prior, edition]:Edition[]=structuredClone(seed.editions);
const selection:Selection={pref_group:'employment',category:'EB-2',area:'NP',manual:0,path:'adjustment'};
const sample={edition,prior,selection,origin:'https://example.invalid',token:'sample',checkedAt:seed.checkedAt};

function checkMarker(message: {body:string; html:string}, chart?:string) {
  for (const text of [message.body, message.html]) {
    assert.equal(text.match(/Your Filing Chart/g)?.length ?? 0, chart ? 1 : 0);
  }
  if (chart) {
    assert(message.body.includes(chart + ' [Your Filing Chart] | '));
    const header = message.html.match(/<th scope="row"[^>]*>.*?<\/th>/g)?.find(cell => cell.includes('Your Filing Chart'));
    assert(header?.includes('>' + chart + '<'));
  }
}

test('alerts answer the five reader questions in order in both formats',()=>{
  for(const path of ['adjustment','consular','tracking'] as const){
    const alert=renderAlert({...sample,selection:{...selection,path}})!;
    checkMarker(alert);
    for(const output of [alert.body,alert.html]){
      const guidance=path==='adjustment'?'We could not verify the USCIS chart choice':path==='consular'?'Follow the NVC instructions sent for your case':'The Dates for Filing chart covers the filing or document stage.';
      const parts=['In the new December 2026 Visa Bulletin for EB-2 (Nepal)','All Chargeability Areas Except Those Listed','Dates for Filing',guidance,'strictly earlier',uscisUrl,'Manage preferences','Unsubscribe'];
      let last=-1;
      for(const part of parts) {
        const index=output.indexOf(part,last+1);
        assert(index>last,part);
        last=index;
      }
      assert.match(output,/C means Current/);
      assert.match(output,/U means Unavailable/);
      assert.match(output,/1 April 2025/);
      assert.match(output,/State Department Visa Bulletin/);
      assert.match(output,/Checked [0-9]{2} [A-Z][a-z]{2} [0-9]{4} [0-9]{2}:[0-9]{2} UTC/);
      assert.match(output,/expire after 90 days/);
      assert.match(output,/Bulletin Watch is independent of USCIS/);
      assert.doesNotMatch(output,/USCIS has not yet confirmed|you are eligible/i);
    }
  }
});

test('the verified chart marker follows this month’s selection, including single-month alerts and corrections',()=>{
  const verified:Edition={...edition,uscis:{employment:{chart:'filing',source:uscisUrl,verifiedAt:seed.checkedAt}}};
  for (const previous of [prior,undefined]) {
    const message=renderAlert({...sample,edition:verified,prior:previous})!;
    checkMarker(message,'Dates for Filing');
    for(const text of [message.body,message.html]){
      assert(text.includes('For EB-2 in December 2026, USCIS uses Dates for Filing. Your cutoff is 15 March 2026.'));
    }
  }
  for (const path of ['tracking','consular'] as const) {
    checkMarker(renderAlert({...sample,edition:verified,selection:{...selection,path}})!);
  }
  checkMarker(renderAlert({...sample,selection:{...selection,pref_group:'family',category:'F1'},edition:verified})!);
  checkMarker(renderAlert({...sample,prior:verified,edition:{...edition,month:'2027-01'}})!);
  const corrected=structuredClone(verified);
  corrected.employment.filing.rows['2nd'][0]='29MAR26';
  const message=renderAlert({...sample,original:verified,edition:corrected})!;
  checkMarker(message,'Dates for Filing');
  assert.match(message.body,/Your cutoff is 29 March 2026/);
  const missing=renderAlert({...sample,edition:verified,selection:{...selection,area:'Missing column',manual:1}})!;
  checkMarker(missing);
  assert.match(missing.body,/We could not verify your cutoff/);
});

test('the marker respects the current or later exception and distinguishes status entries from dates',()=>{
  for (const [code,status] of [['C','Current'],['U','Unavailable']]) {
    const e=structuredClone(edition);
    e.uscis={employment:{chart:'filing',currentOrLaterFinal:true,source:uscisUrl,verifiedAt:seed.checkedAt}};
    if (code==='C') e.employment.final.rows['2nd'][0]=code;
    else e.employment.filing.rows['2nd'][0]=code;
    const message=renderAlert({...sample,edition:e})!;
    checkMarker(message,code==='C'?'Final Action Dates':'Dates for Filing');
    for(const text of [message.body,message.html]){
      assert(text.includes('Your entry is '+status+'.'));
      if (code==='C') {
        assert.match(text,/USCIS also allows Final Action Dates/);
        assert.match(text,/Final Action Dates exception applies/);
      }
    }
  }
});

test('a dated Final Action cutoff must be strictly later to switch the marker',()=>{
  const e=structuredClone(edition);
  e.uscis={employment:{chart:'filing',currentOrLaterFinal:true,source:uscisUrl,verifiedAt:seed.checkedAt}};
  for(const day of ['14','15','16']){
    e.employment.final.rows['2nd'][0]=day+'MAR26';
    const message=renderAlert({...sample,edition:e})!;
    checkMarker(message,day==='16'?'Final Action Dates':'Dates for Filing');
    assert(message.body.includes('Your cutoff is '+(day==='16'?'16':'15')+' March 2026.'));
  }
});

test('corrections describe the specific cutoff or note that changed within one month',()=>{
  const corrected=structuredClone(edition);
  corrected.employment.filing.rows['2nd'][0]='29MAR26';
  const correction=renderAlert({...sample,original:edition,edition:corrected})!;
  assert.match(correction.subject,/^Correction · December 2026 Visa Bulletin \| EB-2 \| Nepal/);
  for(const output of [correction.body,correction.html]){
    assert.match(output,/the filing cutoff moved forward 14 days while the final action cutoff stayed the same/);
    assert.match(output,/Original · December 2026/);
    assert.match(output,/Corrected · December 2026/);
    assert.doesNotMatch(output,/compared with November/);
  }
  const note={category:'EB-2',text:'Example row note.'};
  const notesOnly=renderAlert({...sample,original:edition,edition:{...edition,notes:[note]}})!;
  for(const output of [notesOnly.body,notesOnly.html]){
    assert.match(output,/the notes for this row changed, but neither cutoff moved/);
    assert.match(output,/Example row note/);
  }
});

test('pending wording requires an explicit month and verified later choices produce a full follow-up',()=>{
  const pendingText='<p>USCIS has not yet announced which chart applies for employment-based cases in December 2026.</p>';
  const {pending}=parseUscisGuidance(pendingText,edition.month,uscisUrl,seed.checkedAt);
  assert(pending.employment);
  assert.equal(pending.family,undefined);
  assert.deepEqual(parseUscisGuidance(pendingText,prior.month,uscisUrl,seed.checkedAt).pending,{});
  assert.deepEqual(parseUscisGuidance('<p>Filing chart selection pending.</p>',edition.month,uscisUrl,seed.checkedAt).pending,{});
  const waiting={...edition,uscisPending:pending};
  const waitingAlert=renderAlert({...sample,edition:waiting})!;
  checkMarker(waitingAlert);
  assert.match(waitingAlert.body,/USCIS has not yet confirmed which chart applies for this month/);
  const confirmed:Edition={...waiting,uscis:{employment:{chart:'filing',overrides:{'EB-2':'final'},source:uscisUrl,verifiedAt:seed.checkedAt}}};
  const announced=renderAlert({...sample,edition:confirmed,original:waiting})!;
  checkMarker(announced,'Final Action Dates');
  for(const output of [announced.body,announced.html]){
    assert.match(output,/USCIS confirmed Final Action Dates/);
    assert.match(output,/USCIS uses Final Action Dates\. Your cutoff is 1 April 2025\./);
    assert.match(output,/USCIS specifies Final Action Dates for EB-2/);
    assert.match(output,/Dates for Filing/);
    assert.match(output,/Final Action Dates/);
  }
  const returnedToPending=renderAlert({...sample,edition:waiting,original:confirmed})!;
  checkMarker(returnedToPending);
  for(const output of [returnedToPending.body,returnedToPending.html]){
    assert.match(output,/USCIS reported that its December 2026 filing chart is pending for EB-2 \(Nepal\)/);
    assert.match(output,/USCIS has not yet confirmed which chart applies for this month/);
    assert.doesNotMatch(output,/confirmed unverified|Your cutoff is/);
    assert.match(output,/Dates for Filing/);
    assert.match(output,/Final Action Dates/);
  }
});

test('responsive alerts remain self-contained and escape source text in the HTML', () => {
  const note = 'Example <strong>notice</strong> & exception';
  const message = renderAlert({...sample, edition:{...edition,notes:[{category:'EB-2',text:note}]}})!;
  assert.match(message.html, /@media only screen and \(max-width:600px\)/);
  assert.match(message.html, /prefers-color-scheme:dark/);
  assert.match(message.html, /&lt;strong&gt;notice&lt;\/strong&gt; &amp; exception/);
  assert(message.body.includes(note));
  assert.doesNotMatch(message.html, /<img|<script|<iframe|@import|url\(|EXAMPLE DATA/i);
  for (const version of [message.html, message.body]) {
    assert(version.includes('November 2026'));
    assert(version.includes('December 2026'));
    assert(version.includes('https://example.invalid/manage/#unsubscribe/sample'));
    assert(version.includes('https://example.invalid/manage/#preferences/sample'));
  }
});

test('when an earlier bulletin is missing, show only the verified month and its entries', () => {
  const message = renderAlert({...sample,prior:undefined})!;
  for (const version of [message.body, message.html]) {
    assert.match(version,/could not verify the previous month/);
    assert.match(version,/15 March 2026/);
    assert.match(version,/1 April 2025/);
    assert.doesNotMatch(version,/No change|November 2026/);
  }
});
