import type { Publication } from '../src/lib/bulletin.ts';

interface StoredPublication { checked_at: string; payload: string }

export function verifyImport(stored: StoredPublication | undefined, intended: Publication) {
  if (stored?.checked_at === intended.checkedAt && stored.payload === JSON.stringify(intended)) return;

  const latest = stored?.checked_at ?? 'none';
  throw Error(
    'Could not verify the requested snapshot in D1. Requested check: '+intended.checkedAt+
    '. Stored check: '+latest+'. Inspect the stored bulletin before retrying. '+
    'If the update is missing, recheck the official pages and import them with the new, actual verification time.'
  );
}
