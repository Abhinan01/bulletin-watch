import assert from 'node:assert/strict';
import test from 'node:test';
import seed from '../src/data/verified.json' with { type: 'json' };
import { categories, columnFor, compareDate, countries, fallbackColumn, fullDate, isoCutoff, monthName, preferredEdition, previousMonth, readCell, type Edition } from '../src/lib/bulletin.ts';

test('the lookup and email use the same calendar month across New Year', t => {
  t.mock.timers.enable({apis:['Date'], now:Date.parse('2027-01-01T04:59:59Z')});
  const december = seed.editions[1];
  const january = {...december, month:'2027-01'};
  assert.equal(preferredEdition([december, january]), december);
  t.mock.timers.tick(1000);
  assert.equal(preferredEdition([december, january]), january);
  assert.equal(preferredEdition(seed.editions), december);
  assert.equal(monthName(previousMonth(january.month)), 'December 2026');
});

test('all verified chart rows have one valid cell per official column', () => {
  const editions:Edition[]=seed.editions;
  for (const e of editions) for (const group of [e.family, e.employment]) for (const chart of Object.values(group)) {
    for (const row of Object.values(chart.rows)) {
      assert.equal(row.length, chart.columns.length);
      assert(row.every(v => v === 'C' || v === 'U' || isoCutoff(v)));
    }
  }
});
test('country labels resolve when a chart spells out an ampersand or combines countries',()=>{
  for (const [code,label] of countries) {
    const name=label.replaceAll('&','and');
    assert.equal(columnFor([fallbackColumn,name],code,false),name);
  }
  const columns=[fallbackColumn,'El Salvador, Guatemala and Honduras'];
  for(const country of ['SV','GT','HN']) assert.equal(columnFor(columns,country,false),columns[1]);
  assert.equal(columnFor(columns,'NP',false),fallbackColumn);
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
  assert.equal(fullDate(readCell(e.employment.final, 'EB-3 Other Workers', 'NP', false).value), '1 June 2022');
});
test('priority date must strictly precede the cutoff and C and U retain their meanings', () => {
  assert.match(compareDate('01FEB21', '2021-02-01'), /on or after/);
  assert.match(compareDate('01FEB21', '2021-01-31'), /earlier/);
  assert.match(compareDate('01FEB21', '2021-02-02'), /on or after/);
  assert.equal(fullDate('U'), 'Unavailable');
  assert.equal(fullDate('C'), 'Current');
  assert.equal(isoCutoff('31FEB24'), undefined);
});
