import { mkdirSync, writeFileSync } from 'node:fs';
import { renderAlert } from '../src/lib/email.ts';
import { fallbackColumn,indexUrl,uscisUrl,type Chart,type Edition } from '../src/lib/bulletin.ts';
// Isolated illustrative records. This script is never imported by the Worker or the website.
const chart=(value:string):Chart=>({columns:[fallbackColumn],rows:{'2nd':[value]}});
const edition=(month:string,filing:string):Edition=>({
  month,source:indexUrl,verifiedAt:'2030-06-15T14:00:00Z',notes:[],
  family:{filing:{columns:[],rows:{}},final:{columns:[],rows:{}}},
  employment:{filing:chart(filing),final:chart('01MAY24')},
  uscis:{employment:{chart:'filing',source:uscisUrl,verifiedAt:'2030-06-15T14:05:00Z'}}
});
const example=renderAlert({edition:edition('2030-07','01JUL24'),prior:edition('2030-06','17JUN24'),
  selection:{pref_group:'employment',category:'EB-2',area:'NP',manual:0,path:'adjustment'},
  origin:'https://example.invalid',token:'local-example',checkedAt:'2030-06-15T14:05:00Z',example:true})!;
mkdirSync('previews',{recursive:true});
writeFileSync('previews/eb2-nepal.html',example.html+'\n');
writeFileSync('previews/eb2-nepal.txt','Subject: '+example.subject+'\n\n'+example.body+'\n');
console.log('Local example written to previews/eb2-nepal.html and previews/eb2-nepal.txt');
