import { category, chartNames, countries, isoCutoff, monthName, paths, selectionFacts, uscisUrl, type Edition, type Selection } from './bulletin.ts';
import { eventFor } from './changes.ts';

export function fullDate(raw?:string) {
  if (raw==='C') return 'Current';
  if (raw==='U') return 'Unavailable';
  const iso=raw && isoCutoff(raw);
  return iso ? new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(iso)) : 'Not verified';
}
export function movement(before?:string,after?:string) {
  if (!before || !after) return 'Comparison unavailable';
  if (before===after) return 'No change';
  if (after==='C') return 'Became current';
  if (after==='U') return 'Became unavailable';
  if (before==='U') return 'Became available with a cutoff';
  if (before==='C') return 'Changed from current to a cutoff';
  const days=(Date.parse(isoCutoff(after)!)-Date.parse(isoCutoff(before)!))/86400000;
  return 'Moved '+(days>0?'forward ':'back ')+Math.abs(days)+(Math.abs(days)===1?' day':' days');
}
export interface AlertInput {
  edition:Edition; original?:Edition; prior?:Edition; selection:Selection; origin:string; token:string; checkedAt:string; example?:boolean;
}
const escape=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const verifiedTime=(iso:string)=>new Date(iso).toUTCString().replace('GMT','UTC');
export function renderAlert({edition:e,original,prior,selection:s,origin,token,checkedAt,example}:AlertInput) {
  const event=eventFor(e,original,s);
  if (!event) return;
  const correction=event==='correction', followup=event==='uscis';
  const comparison=correction?original:prior;
  const previous=comparison && selectionFacts(comparison,s);
  const facts=selectionFacts(e,s);
  const month=monthName(e.month);
  const country=s.manual?'Manual column · '+s.area:countries.get(s.area) ?? s.area;
  const categoryName=category(facts.final.label ?? facts.filing.label ?? s.category).name;
  const prefix=correction?'Correction · ':followup?'USCIS chart update · ':'';
  const subject=(example?'[Example] ':'')+prefix+month+' Visa Bulletin | '+s.category+' | '+country;
  const rows=(['filing','final'] as const).map(k=>[chartNames[k],fullDate(previous?.[k].value),fullDate(facts[k].value),movement(previous?.[k].value,facts[k].value)]);
  const bothUnchanged=rows.every(r=>r[3]==='No change');
  const comparisonPeriod=correction?'in the correction':'since the previous month';
  let changes=bothUnchanged?'neither cutoff moved '+comparisonPeriod:!previous?'the previous comparison is unavailable':rows.map(r=>r[0]+' '+(r[3]==='No change'?'stayed the same':r[3].toLowerCase())).join(' and ');
  if(correction && previous) {
    const affected=[];
    if(facts.filing.column!==previous.filing.column || facts.final.column!==previous.final.column) affected.push('the official column changed');
    if(facts.filing.label!==previous.filing.label || facts.final.label!==previous.final.label) affected.push('the official category label changed');
    if(JSON.stringify(facts.notes)!==JSON.stringify(previous.notes)) affected.push('the State Department updated the row notes');
    if(affected.length) changes+=' and '+affected.join(' and ');
  }
  const decision=facts.kind?chartNames[facts.kind]:'unverified';
  if(followup) changes='USCIS announced '+decision+' and '+changes;
  const sentence=(correction?'In the correction for ':'For ')+month+' ('+s.category+', '+country+'), '+changes+'.';
  const prevMonthName=monthName(new Date(Date.UTC(+e.month.slice(0,4),+e.month.slice(5)-2,1)).toISOString().slice(0,7));
  const headings=['Chart',(correction?'Original · ':'Previous · ')+(correction?month:prevMonthName),(correction?'Corrected · ':'This month · ')+month,'Change'];
  const info=[
    ['Bulletin month',month],['Visa category',s.category+' · '+categoryName],
    ['Country of chargeability',s.manual?'Official column selected manually':country],
    ['Official chart column',facts.filing.column===facts.final.column?facts.final.column ?? 'Not verified':'Filing: '+(facts.filing.column ?? 'Not verified')+' · Final action: '+(facts.final.column ?? 'Not verified')],
    ['Processing path',paths[s.path]]
  ];
  const guidance = s.path==='adjustment' ? 'USCIS filing chart for '+month+': '+(facts.kind?decision+' · Your category cutoff: '+fullDate(facts.cutoff):'Unverified · Matching cutoff pending')+'.' : '';
  const textNotes=[facts.exception,...(facts.notes ?? ['Row-specific State Department notes have not been verified.'])].filter(Boolean);
  const checked=['State Department verified '+verifiedTime(e.verifiedAt ?? checkedAt)];
  if(s.path==='adjustment' && facts.decision) checked.push('USCIS verified '+verifiedTime(facts.decision.verifiedAt));
  const links=[['Official Visa Bulletin',e.source]];
  if(comparison && comparison.source!==e.source) links.push(['Previous bulletin',comparison.source]);
  if(s.path==='adjustment') links.push(['USCIS filing charts',facts.decision?.source ?? uscisUrl]);
  links.push(['Manage preferences',origin+'/manage/#preferences/'+token],['Unsubscribe',origin+'/manage/#unsubscribe/'+token]);
  const label=example?'EXAMPLE DATA · Local email preview':'Bulletin Watch';
  const body=[label,'What changed for my selection?',sentence,info.map(pair=>pair.join(': ')).join('\n'),
    [headings,...rows].map(r=>r.join(' | ')).join('\n'),guidance,...textNotes,
    'For a dated cutoff, compare whether your priority date is earlier than the listed date.',checked.join('\n'),
    links.map(pair=>pair.join(': ')).join('\n')].filter(Boolean).join('\n\n');
  const cells=(row:string[],header=false)=>row.map((v,i)=>{
    const tag=header||i===0?'th':'td';
    const scope=header?' scope="col"':i===0?' scope="row"':'';
    return '<'+tag+scope+' style="border-bottom:1px solid #cfc9bf;text-align:left;vertical-align:top;padding:8px 4px">'+escape(v)+'</'+tag+'>';
  }).join('');
  const html='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+escape(subject)+'</title></head>'+
    '<body style="margin:0;background:#faf8f3;color:#282323;font:16px/1.5 Arial,sans-serif"><main style="max-width:620px;margin:auto;padding:18px">'+
    '<div style="border-top:4px solid #682b3b;padding-top:12px;color:#682b3b;font-weight:bold">'+escape(label)+'</div><h1 style="font:30px/1.15 Georgia,serif">What changed for my selection?</h1><p>'+escape(sentence)+'</p>'+
    info.map(([k,v])=>'<div><strong>'+escape(k)+'</strong> · '+escape(v)+'</div>').join('')+
    '<table style="width:100%;border-collapse:collapse;margin:18px 0;font-size:15px"><thead><tr>'+cells(headings,true)+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+cells(r)+'</tr>').join('')+'</tbody></table>'+
    (guidance?'<p style="padding:12px;border-left:4px solid #682b3b;background:#f0e9e2"><strong>'+escape(guidance)+'</strong></p>':'')+
    textNotes.map(n=>'<p>'+escape(n)+'</p>').join('')+'<p>For a dated cutoff, compare whether your priority date is earlier than the listed date.</p><footer style="border-top:1px solid #cfc9bf;padding-top:10px;font-size:14px">'+
    checked.map(t=>'<div>'+escape(t)+'</div>').join('')+'<p>'+links.map(([title,url])=>'<a style="color:#682b3b" href="'+escape(url)+'">'+escape(title)+'</a>').join(' · ')+'</p></footer></main></body></html>';
  return {subject,body,html};
}
