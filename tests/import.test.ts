import assert from 'node:assert/strict';
import test from 'node:test';
import seed from '../src/data/verified.json' with { type: 'json' };
import { verifyImport } from '../scripts/verify-import.ts';
import { publicationWrites } from '../src/lib/publication-update.ts';

test('manual import confirms exact contents and detects a concurrent or newer USCIS check', () => {
  const intended = structuredClone(seed);
  intended.editions[0].family.final.rows.F1[0] = '01JAN24';
  const current = {...seed, checkedAt: new Date(Date.parse(intended.checkedAt) + 60000).toISOString()};

  assert.deepEqual(publicationWrites(current, intended, seed.checkedAt), []);
  assert.throws(() => verifyImport({checked_at: current.checkedAt, payload: JSON.stringify(current)}, intended), /recheck the official pages/);
  assert.throws(() => verifyImport({checked_at: intended.checkedAt, payload: JSON.stringify(seed)}, intended), /Could not verify/);
  assert.throws(() => verifyImport(undefined, intended), /Could not verify/);
  verifyImport({checked_at: intended.checkedAt, payload: JSON.stringify(intended)}, intended);
});
