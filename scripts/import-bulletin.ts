import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import seed from '../src/data/verified.json' with {type:'json'};
import { discover, parseEdition } from '../worker/source.ts';
import { publicationWrites } from '../src/lib/publication-update.ts';
import type { Publication } from '../src/lib/bulletin.ts';

const {values} = parseArgs({options:{index:{type:'string'},current:{type:'string'},upcoming:{type:'string'},
  'checked-at':{type:'string'},remote:{type:'boolean'},bundled:{type:'boolean'}}});
let next: Publication;
if (values.bundled) {
  next = seed;
} else {
  if (!values.index || !values.current || !values['checked-at'] || !/(?:Z|[+-]\d{2}:\d{2})$/.test(values['checked-at'])) {
    throw Error('Supply --index FILE --current FILE --checked-at ISO_TIMESTAMP_WITH_ZONE and --upcoming FILE when published.');
  }
  const time = new Date(values['checked-at']);
  if (!Number.isFinite(time.getTime()) || time.getTime()>Date.now()+60000) throw Error('Invalid source-check time');
  const refs = discover(readFileSync(values.index,'utf8'),time);
  if (!!values.upcoming !== (refs.length === 2)) throw Error('The files must cover every edition listed for this check.');
  next = {checkedAt:time.toISOString(),editions:refs.map((ref,i)=>
    parseEdition(readFileSync(i===0 ? values.current! : values.upcoming!,'utf8'),ref.month,ref.source))};
}
const cli = resolve('node_modules/wrangler/bin/wrangler.js');
const args = [cli,'d1','execute','DB',values.remote ? '--remote' : '--local','--json'];
function query(sql: string) {
  return JSON.parse(execFileSync(process.execPath,[...args,'--command',sql],{encoding:'utf8'}))[0].results;
}
const previousData = query('SELECT payload FROM publication WHERE id=1')[0]?.payload;
const previous = previousData ? JSON.parse(previousData) : seed;
const writes = publicationWrites(previous,next,seed.checkedAt);
if (!previousData && next.checkedAt === seed.checkedAt) {
  writes.push({sql:'INSERT OR IGNORE INTO publication(id,checked_at,payload) VALUES(1,?,?)',values:[seed.checkedAt,JSON.stringify(seed)]});
}
if (writes.length) {
  const dir=mkdtempSync(join(tmpdir(),'bulletin-watch-'));
  try {
    const file=join(dir,'publication.sql');
    const sql=writes.map(w=>{
      let i=0;
      return w.sql.replace(/\?/g,()=>{
        const value=w.values[i++];
        return value===null ? 'NULL' : typeof value==='number' ? String(value) : "'"+value.replaceAll("'","''")+"'";
      })+';';
    }).join('\n');
    writeFileSync(file,sql,{mode:0o600});
    execFileSync(process.execPath,[...args,'--file',file,'--yes'],{stdio:['ignore','pipe','inherit']});
  } finally { rmSync(dir,{recursive:true,force:true}); }
}
const saved = query('SELECT checked_at FROM publication WHERE id=1')[0]?.checked_at;
if (!saved || saved < next.checkedAt) throw Error('Concurrent source update. Re-run the import.');
console.log('Last verified source check stored in D1:', saved);
