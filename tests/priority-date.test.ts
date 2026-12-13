import { test } from 'node:test';
import assert from 'node:assert/strict';
import { priorityISO, shiftMonth } from '../src/lib/priority-date.ts';

test('priority date accepts US dates, phone keypad digits and ISO, with no calendar rollover', () => {
  for (const value of ['02/09/2024', ' 2/9/2024 ', '02092024', '2024-02-09']) {
    assert.equal(priorityISO(value), '2024-02-09');
  }
  assert.equal(priorityISO('02/29/2000'), '2000-02-29');
  for (const value of ['', '2/29/1900', '2025-02-29', '04/31/2025', '13/01/2024', '1/1/24', '00/11/2001', '01/10/0000']) {
    assert.equal(priorityISO(value), '');
  }
});

test('calendar navigation handles leap days, month ends and year changes', () => {
  const move = (iso: string, months: number) => shiftMonth(new Date(iso), months).toISOString().slice(0,10);
  assert.equal(move('2024-01-31', 1), '2024-02-29');
  assert.equal(move('2024-02-29', -12), '2023-02-28');
  assert.equal(move('2025-12-31', 1), '2026-01-31');
  assert.equal(move('2024-05-31', -1), '2024-04-30');
});
