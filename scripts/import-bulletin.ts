import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import seed from '../src/data/verified.json' with {type:'json'};
import { mergeUscisGuidance, parseUscisGuidance } from '../worker/guidance.ts';
import { uscisUrl } from '../src/lib/bulletin.ts';
import { discover, parseEdition } from '../worker/source.ts';
import { archiveQuery, readHistory, publicationWrites, type Write } from '../src/lib/publication-update.ts';
import type { Publication } from '../src/lib/bulletin.ts';
import { verifyImport } from './verify-import.ts';

const {values} = parseArgs({options:{index:{type:'string'},current:{type:'string'},upcoming:{type:'string'},
  uscis:{type:'string'},'uscis-only':{type:'boolean'},config:{type:'string'},
  'checked-at':{type:'string'},remote:{type:'boolean'},bundled:{type:'boolean'}}});

function checkedTime() {
  const value=values['checked-at'];
  if(!value || !/(?:Z|[+-]\d{2}:\d{2})$/.test(value)) throw Error('Supply --checked-at ISO_TIMESTAMP_WITH_ZONE.');
  const time=new Date(value);
  if(!Number.isFinite(time.getTime()) || time.getTime()>Date.now()+60000) throw Error('Invalid source-check time');
  return time;
}

function readState():Publication {
  if(!values.index || !values.current) throw Error('Supply --index FILE --current FILE, plus --upcoming FILE when published.');
  const time=checkedTime();
  const refs=discover(readFileSync(values.index,'utf8'),time);
  if(!!values.upcoming!==(refs.length===2)) throw Error('The files must cover every edition listed for this check.');
  return {checkedAt:time.toISOString(),editions:refs.map((ref,i)=>
    parseEdition(readFileSync(i===0?values.current!:values.upcoming!,'utf8'),ref.month,ref.source))};
}
if(values['uscis-only'] && (!values.uscis || values.bundled || values.index || values.current || values.upcoming)) {
  throw Error('Use --uscis-only with --uscis FILE and --checked-at only, plus any database options.');
}
const cli = resolve('node_modules/wrangler/bin/wrangler.js');
const args = [cli,'d1','execute','DB',values.remote ? '--remote' : '--local','--json'];
if(values.config) args.push('--config',values.config);
function query(sql: string) {
  return JSON.parse(execFileSync(process.execPath,[...args,'--command',sql],{encoding:'utf8'}))[0].results;
}
function statementText({sql,values}:Write) {
  let i=0;
  return sql.replace(/\?/g,()=>{
    const value=values[i++];
    return value===null ? 'NULL' : typeof value==='number' ? String(value) : "'"+value.replaceAll("'","''")+"'";
  });
}
const previousData = query('SELECT payload FROM publication WHERE id=1')[0]?.payload;
const previous:Publication=previousData ? JSON.parse(previousData):seed;
const uscisHtml=values.uscis?readFileSync(values.uscis,'utf8'):'';
const uscisOnly=values['uscis-only']===true;
const next:Publication=values.bundled?seed:uscisOnly
  ? {checkedAt:checkedTime().toISOString(),editions:structuredClone(previous.editions)}
  : readState();
const missing=next.editions.filter(e=>!previous.editions.some(p=>p.month===e.month));
const history=readHistory(query(statementText(archiveQuery(next.editions))),missing);
if(!values.bundled){
  let verifiedChoice=false;
  for(const edition of next.editions){
    const guidance=parseUscisGuidance(uscisHtml,edition.month,uscisUrl,next.checkedAt);
    const old=previous.editions.find(entry=>entry.month===edition.month) ?? history.find(entry=>entry.month===edition.month);
    Object.assign(edition,mergeUscisGuidance(old,guidance));
    edition.verifiedAt=uscisOnly?(old?.verifiedAt ?? previous.checkedAt):next.checkedAt;
    verifiedChoice ||= !!(Object.keys(guidance.choices).length || Object.keys(guidance.pending).length);
  }
  if(uscisOnly && !verifiedChoice) throw Error('No verified USCIS guidance matched the stored bulletin months.');
}
const writes = previousData ? publicationWrites(previous,next,seed.checkedAt,Date.now(),history) : [];

if (!previousData) {
  writes.push({sql:'INSERT OR IGNORE INTO publication(id,checked_at,payload) VALUES(1,?,?)',values:[next.checkedAt,JSON.stringify(next)]});
}
if (writes.length) {
  const dir=mkdtempSync(join(tmpdir(),'bulletin-watch-'));
  try {
    const file=join(dir,'publication.sql');
    const sql=writes.map(w=>statementText(w)+';').join('\n');
    writeFileSync(file,sql,{mode:0o600});
    execFileSync(process.execPath,[...args,'--file',file,'--yes'],{stdio:['ignore','pipe','inherit']});
  } finally { rmSync(dir,{recursive:true,force:true}); }
}
const saved = query('SELECT checked_at,payload FROM publication WHERE id=1')[0];
verifyImport(saved,next);
console.log('Verified the imported bulletin snapshot in D1:', next.checkedAt);
