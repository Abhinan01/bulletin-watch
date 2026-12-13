// The file built from this prototype has a network-disabled CSP. It never
// subscribes, persists a priority date or communicates with the live Worker.
import { categories, chartNames, checkTime, compareDate, countries, monthName, normalize, paths, selectionFacts, uscisUrl, type Edition, type Group, type Selection } from '../../src/lib/bulletin.ts';
import { fullDate, movement } from '../../src/lib/email.ts';
import seed from '../../src/data/verified.json';
import december from './december.json';

const editions:Edition[]=[seed.editions[0],december as Edition];
const root=document.documentElement;
const el=(id:string)=>document.getElementById(id)!;
const input=(id:string)=>el(id) as HTMLInputElement;
const select=(id:string)=>el(id) as HTMLSelectElement;
const link=(id:string)=>el(id) as HTMLAnchorElement;
const text=(id:string,value:string)=>el(id).textContent=value;
const form=el('query') as HTMLFormElement;
const terms=input('terms'),country=input('country');
const group=()=>form.querySelector<HTMLInputElement>('[name=group]:checked')!.value as Group;
const current=()=>editions[Number(select('month').value)];
let manual=false,area='NP';
const selection=():Selection=>({pref_group:group(),category:select('category').value,area:manual?select('column').value:area,manual:+manual,path:select('path').value as Selection['path']});
const options=(id:string,items:string[][])=>{
  const field=select(id),value=field.value;
  field.replaceChildren(...items.map(([value,label])=>new Option(label,value)));
  if(items.some(item=>item[0]===value)) field.value=value;
};
function updateFields(){
  const bulletin=current(),g=group();
  options('category',categories(bulletin,g).map(({id,name})=>[id,id+' — '+name]));
  options('column',[...new Set([...bulletin[g].filing.columns,...bulletin[g].final.columns])].map(c=>[c,c]));
  el('family-tip').hidden=g!=='family';
  text('heading',monthName(bulletin.month));
  text('time',checkTime(bulletin.verifiedAt??seed.checkedAt));
  link('official').href=bulletin.source;
}
function change(show=false){
  for(const id of ['category','path','column']){
    const field=select(id);
    const label=field.parentElement!.querySelector('.chosen')!;
    label.textContent=field.selectedOptions[0]?.textContent??'';
  }
  const s=selection();
  const facts=selectionFacts(current(),s);
  const column=facts.filing.column===facts.final.column?facts.final.column:[facts.filing.column,facts.final.column].join(' / ');
  text('mapping',manual?'Manual chart selection':(area ? countries.get(area)+' → '+column:'Select a country from the list.'));
  el('answer').hidden=!show;
  el('guide').hidden=show;
}
function element(tag:string,label:string,className=''){
  const node=document.createElement(tag);
  node.className=className;
  node.textContent=label;
  return node;
}
function result(){
  change(true);
  const edition=current(),s=selection(),facts=selectionFacts(edition,s);
  const previous=edition===editions[1]?selectionFacts(editions[0],s):null;
  const sideBySide=root.classList.contains('index') && previous;
  const summary=el('summary');
  summary.replaceChildren(element('span',s.category),element('span',' / ','sep'),element('span',manual?s.area:countries.get(area)!));
  text('period',monthName(edition.month));
  text('official-column',manual?'Manual column':facts.filing.column===facts.final.column?facts.final.column!:'Filing · '+facts.filing.column+' / Final action · '+facts.final.column);
  const values=el('dates');
  values.replaceChildren();
  const table=document.createElement('table');
  const head=table.createTHead().insertRow();
  const columns=sideBySide?['Chart',monthName(editions[0].month),monthName(edition.month),'Change']:['Chart','Cutoff'];
  for(const label of columns) head.append(element('th',label));
  const body=table.createTBody();
  for(const key of ['filing','final'] as const){
    const value=facts[key].value;
    const row=body.insertRow();
    const name=element('th',chartNames[key]);
    name.setAttribute('scope','row');row.append(name);
    if(sideBySide) row.append(element('td',fullDate(previous[key].value),'prior'));
    row.append(element('td',fullDate(value),'value'));
    if(sideBySide){
      row.cells[1].dataset.period=columns[1];
      row.cells[2].dataset.period=columns[2];
      row.append(element('td',movement(previous[key].value,value),'movement'));
    }
    const comparison=compareDate(value,input('priority').value);
    if(comparison) name.append(element('small',comparison));
  }
  table.className=sideBySide?'compare':'values';
  values.append(table);
  const callout=el('decision');
  if(s.path==='adjustment' && facts.kind){
    callout.replaceChildren(element('strong','USCIS filing chart'),element('span',chartNames[facts.kind]+' · '+fullDate(facts.cutoff)));
  }else{
    callout.textContent=s.path==='adjustment'?'We could not verify the USCIS chart choice.':s.path==='consular'?'The State Department publishes both charts. Follow your individual National Visa Center instructions.':'Dates for Filing covers the filing stage. Final Action Dates covers visa number availability.';
  }
  el('notes').replaceChildren(...[facts.exception,...facts.notes??[]].filter(Boolean).map(note=>element('p',note)));
  link('state-link').href=edition.source;
  link('uscis-link').href=facts.decision?.source??uscisUrl;
}
form.onsubmit=event=>{
  event.preventDefault();
  if(!form.reportValidity()) return;
  result();el(root.classList.contains('index')?'summary':'answer-title').focus({preventScroll:true});
  el('answer').scrollIntoView({block:'nearest'});
};
select('month').onchange=()=>{updateFields();change()};
for(const radio of form.querySelectorAll<HTMLInputElement>('input[type=radio]')) radio.onchange=()=>{updateFields();change()};
for(const id of ['category','column','path','priority','terms']) el(id).oninput=()=>change();
el('manual').onclick=()=>{
  manual=!manual;
  text('manual',manual?'Choose country':'Choose chart column');
  text('area-label',manual?'Official column':'Country of chargeability');
  el('area-label').setAttribute('for',manual?'column':'country');
  el('manual-box').hidden=!manual;
  el('searchbox').hidden=el('country-help').hidden=country.disabled=manual;
  change();
  (manual?select('column'):country).focus();
};
const list=el('options');
const names=[...countries].sort((a,b)=>a[1].localeCompare(b[1]));
let selected=-1,shown=names;
function closeList(){
  list.hidden=true;country.setAttribute('aria-expanded','false');country.removeAttribute('aria-activedescendant');
}
function choose(code:string){
  country.value=countries.get(code)!;area=code;country.setCustomValidity('');closeList();change();
}
function showList(){
  const query=area?'':normalize(country.value);
  shown=names.filter(([code,name])=>normalize(name).includes(query)||query===code.toLowerCase());
  shown.sort((a,b)=>+normalize(b[1]).startsWith(query)-+normalize(a[1]).startsWith(query));
  list.replaceChildren(...shown.map(([code,name])=>{
    const option=element('li',name);
    option.id='option-'+code;option.setAttribute('role','option');
    option.onpointerdown=event=>event.preventDefault();
    option.onclick=()=>choose(code);
    return option;
  }));
  selected=-1;
  list.hidden=!shown.length;country.setAttribute('aria-expanded',String(!list.hidden));
}
country.onfocus=()=>country.select();
country.onclick=()=>{country.select();showList()};
country.onblur=closeList;
country.oninput=()=>{
  area=names.find(([,name])=>normalize(name)===normalize(country.value))?.[0]??'';
  country.setCustomValidity(area?'':'Choose a country from the list.');
  change();if(area) closeList();else showList();
};
country.onkeydown=e=>{
  if(e.key==='Escape') {closeList();return}
  if(e.key==='Enter'&&!list.hidden&&shown.length){e.preventDefault();choose(shown[Math.max(0,selected)][0]);return}
  if(!['ArrowDown','ArrowUp'].includes(e.key)) return;
  e.preventDefault();
  if(list.hidden) showList();
  if(!shown.length) return;
  selected=Math.max(0,Math.min(shown.length-1,selected+(e.key==='ArrowDown'?1:-1)));
  Array.from(list.children).forEach((child,i)=>child.setAttribute('aria-selected',String(i===selected)));
  const item=list.children[selected];
  country.setAttribute('aria-activedescendant',item.id);
  item.scrollIntoView({block:'nearest'});
};
const info={
  guide:['Reading the dates','The filing chart covers the filing or document stage. Final Action Dates shows when visa numbers may be available. A date must be strictly earlier than the cutoff. Current means all priority dates. Unavailable means no visa numbers are available.'],
  sources:['Sources and privacy','This offline design preview uses saved State Department bulletins and USCIS filing guidance. The lookup runs only in this page. No email or priority date is saved. The production checker runs on weekdays, every 10 minutes midmonth and every 30 minutes during the first 10 and last 5 days.'],
  terms:['Terms of Service','This is a local design preview. The checkbox only demonstrates the lookup flow. No consent is recorded and no subscription is created. Bulletin Watch is an independent reference and does not determine eligibility.'],
  manage:['Manage alerts','This preview has no connection to subscriber records. You can manage a real subscription from the private link in a Bulletin Watch email.'],
  mail:['Email preview only','Email signup is disabled here. On the live site, subscribers receive a confirmation link before alerts start. They can unsubscribe from every alert.']
};
const dialog=document.querySelector('dialog')!;
for(const button of document.querySelectorAll<HTMLButtonElement>('[data-info]')) button.onclick=()=>{
  const key=button.dataset.info as keyof typeof info;
  const [title,body]=info[key];
  text('about',title);text('detail',body);el('links').replaceChildren();
  if(key==='sources'||key==='guide'){
    for(const [label,url] of [['Official bulletin ↗',current().source],['USCIS ↗',uscisUrl]]){
      const a=document.createElement('a');a.href=url;a.textContent=label;a.target='_blank';a.rel='noopener noreferrer';el('links').append(a);
    }
  }
  dialog.showModal();
};
el('close').onclick=()=>dialog.close();
el('burger').onclick=()=>{
  const open=el('nav').classList.toggle('open');el('burger').setAttribute('aria-expanded',String(open));
};
el('nav').onclick=()=>{el('nav').classList.remove('open');el('burger').setAttribute('aria-expanded','false')};
for(const anchor of document.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')) anchor.onclick=event=>{
  event.preventDefault();
  if(anchor.hash==='#top') window.scrollTo(0,0);
  else el('lookup').scrollIntoView();
};
el('tone').onclick=()=>root.dataset.tone=root.dataset.tone==='dark'?'light':'dark';
options('path',Object.entries(paths));
select('path').value='adjustment';
// Leave the native picker in place while allowing long selected names to wrap.
for(const id of ['category','path','column']){
  const label=element('span','','chosen');
  label.setAttribute('aria-hidden','true');
  select(id).after(label);
}
updateFields();
select('category').value='EB-2';
if(root.dataset.example==='result') {terms.checked=true;result()} else change();
