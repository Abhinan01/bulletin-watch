import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceInterval, sourceDue } from '../worker/schedule.ts';

test('weekday checks speed up midmonth and slow down on the first ten and last five calendar days',()=>{
  for(const [date,minutes] of [
    ['2026-12-01',30],['2026-12-10',30],['2026-12-11',10],
    ['2026-12-14',10],['2026-12-28',30],['2026-12-31',30],
    ['2026-11-25',10],['2026-11-26',30],
    ['2026-02-23',10],['2026-02-24',30],
    ['2028-02-24',10],['2028-02-25',30],['2028-02-29',30]
  ] as const) {
    const time=Date.parse(date+'T16:00Z');
    assert.equal(sourceInterval(time),minutes,date);
    const ticks=[0,10,20,30,40,50].filter(m=>sourceDue(time+m*60000,time+m*60000));
    assert.deepEqual(ticks,minutes===10?[0,10,20,30,40,50]:[0,30]);
  }
});
test('weekends use Eastern midnight through both DST transitions and defer late Friday jobs',()=>{
  for(const [friday,monday] of [
    ['2026-12-12T04:30Z','2026-12-14T05:00Z'],
    ['2026-03-07T04:30Z','2026-03-09T04:00Z'],
    ['2026-10-31T03:30Z','2026-11-02T05:00Z']
  ]) {
    const before=Date.parse(friday),after=Date.parse(monday);
    assert.equal(sourceDue(before,before),true);
    assert.equal(sourceDue(before,before+1800000),false);
    for(let time=before+1800000;time<after;time+=600000) {
      assert.equal(sourceInterval(time),null);
      assert.equal(sourceDue(time,time),false);
    }
    assert.equal(sourceDue(after,after),true);
  }
});
