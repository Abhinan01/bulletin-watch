import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { operatorDetails } from '../worker/operator.ts';

const configFile='.pilot.wrangler.jsonc';
const config=existsSync(configFile) ? JSON.parse(readFileSync(configFile,'utf8')) : undefined;
if(config?.workers_dev!==true || config.vars?.PUBLIC_ENABLED!=='true' || !operatorDetails(config.vars ?? {}) ||
   JSON.stringify(config.triggers?.crons)!==JSON.stringify(['*/10 * * * *'])){
  console.error('Public deployment is blocked. Follow the launch checklist, set the real operator details, and enable public hosting and the 10-minute schedule in .pilot.wrangler.jsonc.');
  process.exit(1);
}
const cli='node_modules/wrangler/bin/wrangler.js';
const run=(tool:string,args:string[])=>execFileSync(tool,args,{stdio:'inherit'});
run('npm',['run','check']);
run('npm',['run','build']);
run(process.execPath,[cli,'d1','migrations','apply','DB','--remote','--config',configFile]);
const secrets=existsSync('.pilot.secrets.json')?['--secrets-file','.pilot.secrets.json']:[];
run(process.execPath,[cli,'deploy','--config',configFile,...secrets]);
