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
      const guidance=path==='adjustment'?'We could not verify the USCIS chart choice':path==='consular'?'Follow the NVC instructions sent for your case':'Dates for Filing is used in the document or filing stage.';
      const parts=['published the December 2026 bulletin','All Chargeability Areas Except Those Listed','Dates for Filing','strictly earlier',guidance,uscisUrl,'Manage preferences','Unsubscribe'];
      let last=-1;
      for(const part of parts) {
        const index=output.indexOf(part,last+1);
        assert(index>last,part);
        last=index;
      }
      assert.match(output,/C means Current/);
      assert.match(output,/U means Unavailable/);
      assert.match(output,/1 April 2025/);
      assert.doesNotMatch(output,/USCIS has not yet confirmed|you are eligible/i);
    }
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
    assert.match(output,/USCIS reported that its filing chart is pending for the December 2026 bulletin for EB-2 · Nepal/);
    assert.match(output,/USCIS has not yet confirmed which chart applies for this month/);
    assert.doesNotMatch(output,/confirmed unverified|Your category cutoff:/);
    assert.match(output,/Dates for Filing/);
    assert.match(output,/Final Action Dates/);
  }
});
