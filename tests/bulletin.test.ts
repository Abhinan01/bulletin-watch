import assert from 'node:assert/strict';
import test from 'node:test';
import seed from '../src/data/verified.json' with { type: 'json' };
import { categories, columnFor, compareDate, displayCutoff, fallbackColumn, isoCutoff, readCell } from '../src/lib/bulletin.ts';

test('all verified chart rows have one valid cell per official column', () => {
  for (const e of seed.editions) for (const group of [e.family, e.employment]) for (const chart of Object.values(group)) {
    for (const row of Object.values(chart.rows)) {
      assert.equal(row.length, chart.columns.length);
      assert(row.every(v => v === 'C' || v === 'U' || isoCutoff(v)));
    }
  }
});
test('country resolution follows each chart and preserves manual choices', () => {
  const columns = seed.editions[0].family.final.columns;
  assert.equal(columnFor(columns, 'CN', false), 'CHINA-mainland born');
  assert.equal(columnFor(columns, 'NP', false), fallbackColumn);
  assert.equal(columnFor([...columns, 'NEPAL'], 'NP', false), 'NEPAL');
  assert.equal(columnFor(columns, 'UNKNOWN', false), undefined);
  assert.equal(columnFor(columns, 'INDIA', true), 'INDIA');
});
test('matches distinct employment rows across differences in official wording', () => {
  const e = seed.editions[0];
  assert.equal(categories(e, 'employment').length, 10);
  assert.equal(readCell(e.employment.filing, 'EB-5 Infrastructure', 'IN', false).value, 'C');
  assert.equal(displayCutoff(readCell(e.employment.final, 'EB-3 Other Workers', 'NP', false).value), '01 Jun 2022');
});
test('priority date must strictly precede the cutoff and C and U retain their meanings', () => {
  assert.match(compareDate('01FEB21', '2021-02-01'), /on or after/);
  assert.match(compareDate('01FEB21', '2021-01-31'), /earlier/);
  assert.match(compareDate('01FEB21', '2021-02-02'), /on or after/);
  assert.equal(displayCutoff('U'), 'Unavailable');
  assert.equal(displayCutoff('C'), 'Current');
  assert.equal(isoCutoff('31FEB24'), undefined);
});
