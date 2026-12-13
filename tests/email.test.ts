import test from 'node:test';
import assert from 'node:assert/strict';
import seed from '../src/data/verified.json' with {type:'json'};
import {renderAlert} from '../src/lib/email.ts';
import {uscisUrl, type Edition, type Selection} from '../src/lib/bulletin.ts';
import {parseUscisGuidance} from '../worker/guidance.ts';

const [prior, edition]:Edition[]=structuredClone(seed.editions);
const selection:Selection={pref_group:'employment',category:'EB-2',area:'NP',manual:0,path:'adjustment'};
const sample={edition,prior,selection,origin:'https://example.invalid',token:'sample',checkedAt:seed.checkedAt};

test('alerts answer the five reader questions in order in both formats',()=>{
  for(const path of ['adjustment','consular','tracking'] as const){
    const alert=renderAlert({...sample,selection:{...selection,path}})!;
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
  assert.match(waitingAlert.body,/USCIS has not yet confirmed which chart applies for this month/);
  const confirmed:Edition={...waiting,uscis:{employment:{chart:'filing',overrides:{'EB-2':'final'},source:uscisUrl,verifiedAt:seed.checkedAt}}};
  const announced=renderAlert({...sample,edition:confirmed,original:waiting})!;
  for(const output of [announced.body,announced.html]){
    assert.match(output,/USCIS confirmed Final Action Dates/);
    assert.match(output,/Your category cutoff: 1 April 2025/);
    assert.match(output,/USCIS specifies Final Action Dates for EB-2/);
    assert.match(output,/Dates for Filing/);
    assert.match(output,/Final Action Dates/);
  }
  const returnedToPending=renderAlert({...sample,edition:waiting,original:confirmed})!;
  for(const output of [returnedToPending.body,returnedToPending.html]){
    assert.match(output,/USCIS reported that its December 2026 filing chart is pending for EB-2 \(Nepal\)/);
    assert.match(output,/USCIS has not yet confirmed which chart applies for this month/);
    assert.doesNotMatch(output,/confirmed unverified|Your category cutoff:/);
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
