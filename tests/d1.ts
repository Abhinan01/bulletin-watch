import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { Env } from '../worker/store.ts';
import { mailDns } from '../worker/mail-domain.ts';
import type { TestContext } from 'node:test';

// Fixture inboxes have no real DNS or delivery. Exercise the real resolver
// separately with deterministic responses in mail-domain.test.ts.
export function fixtureMailDns(t: TestContext) {
  t.mock.method(mailDns, 'query', async () => ['10 mx.example.invalid.']);
}

// SQLite in memory, using the same schema and atomic batches as the Worker.
export function database(lastMigration='9999') {
  const db=new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON');
  for(const name of readdirSync('migrations').filter(name=>name<lastMigration).sort()) db.exec(readFileSync('migrations/'+name,'utf8'));
  function prepare(sql:string, args: any[] = []) {
    const stmt=db.prepare(sql);
    return {
      bind:(...values:any[])=>prepare(sql,values),
      first:(column?:string)=>{const row=stmt.get(...args);return column ? row?.[column] ?? null : row ?? null;},
      all:()=>({results:stmt.all(...args)}),
      run:()=>stmt.columns().length
        ? {results:stmt.all(...args),meta:db.prepare('SELECT changes() AS changes').get()}
        : {results:[],meta:stmt.run(...args)}
    };
  }
  const env={ DB:{prepare, batch:(items:any[])=>{
    db.exec('BEGIN');
    try { const result=items.map(i=>i.run()); db.exec('COMMIT'); return result; }
    catch(e) {db.exec('ROLLBACK');throw e;}
  }},MAIL_ENABLED:'true',MAILAPP_URL:'https://script.google.com/macros/s/example/exec',MAILAPP_SECRET:'development fixture only'.repeat(2),PUBLIC_ORIGIN:'https://example.example.workers.dev',OPERATOR_NAME:'Fixture operator',OPERATOR_EMAIL:'operator@fixture.test'} as unknown as Env;
  return {db,env};
}
