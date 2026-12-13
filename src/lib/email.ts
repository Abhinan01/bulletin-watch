import { category, chartNames, countries, groups, isoCutoff, monthName, paths, selectionFacts, uscisUrl, type Edition, type Selection } from './bulletin.ts';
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
  const country=s.manual?'Chart column · '+s.area:countries.get(s.area) ?? s.area;
  const categoryName=category(facts.final.label ?? facts.filing.label ?? s.category).name;
  const prefix=correction?'Correction · ':followup?'USCIS chart update · ':'';
  const subject=(example?'[Example] ':'')+prefix+month+' Visa Bulletin | '+s.category+' | '+country;
  const rows=(['filing','final'] as const).map(k=>[chartNames[k],fullDate(previous?.[k].value),fullDate(facts[k].value),movement(previous?.[k].value,facts[k].value)]);
  const prevMonthName=monthName(new Date(Date.UTC(+e.month.slice(0,4),+e.month.slice(5)-2,1)).toISOString().slice(0,7));
  const bothUnchanged=rows.every(r=>r[3]==='No change');
  let changes:string;
  if (!previous) changes='we could not verify the previous month’s cutoffs';
  else if (bothUnchanged) changes='neither cutoff moved';
  else {
    const movementSummary=rows.map((row,i)=>{
      const label=i===0?'the filing cutoff':'the final action cutoff';
      if(row[3]==='Comparison unavailable') return 'we could not compare '+label;
      return label+' '+(row[3]==='No change'?'stayed the same':row[3].toLowerCase());
    });
    changes=movementSummary.join(' while ');
  }
  if(correction && previous) {
    const affected=[];
    if(facts.filing.column!==previous.filing.column || facts.final.column!==previous.final.column) affected.push('the official column changed');
    if(facts.filing.label!==previous.filing.label || facts.final.label!==previous.final.label) affected.push('the official category label changed');
    if(JSON.stringify(facts.notes)!==JSON.stringify(previous.notes)) affected.push('the notes for this row changed');
    if(affected.length) changes=affected.join(' and ')+(bothUnchanged?', but ':' and ')+changes;
  }
  const decision=facts.kind?chartNames[facts.kind]:'unverified';
  const pending=s.path==='adjustment' ? e.uscisPending?.[s.pref_group] : undefined;
  const selectionLabel=s.category+' ('+country+')';
  let summary='In the new '+month+' Visa Bulletin for '+selectionLabel+', ';
  if(correction) summary='In the corrected '+month+' Visa Bulletin for '+selectionLabel+', ';
  else if(followup) {
    if(facts.kind) summary='USCIS confirmed '+decision+' for '+selectionLabel+' in '+month;
    else if(pending) summary='USCIS reported that its '+month+' filing chart is pending for '+selectionLabel;
    else summary='We could not verify the '+month+' USCIS chart choice for '+selectionLabel;
    summary+=', and ';
  }
  const sentence=summary+changes+'.';
  const headings=['Chart',(correction?'Original · ':'Previous · ')+(correction?month:prevMonthName),(correction?'Corrected · ':'This month · ')+month,'Change'];
  const info=[
    ['Bulletin month',month],['Visa category',s.category+' · '+categoryName],
    ['Country of chargeability',s.manual?'You chose a chart column directly':country],
    ['Official chart column',facts.filing.column===facts.final.column?facts.final.column ?? 'Not verified':'Filing: '+(facts.filing.column ?? 'Not verified')+' · Final action: '+(facts.final.column ?? 'Not verified')],
    ['Processing path',paths[s.path]]
  ];
  const guidance=s.path==='adjustment'
    ? facts.kind
      ? 'USCIS filing chart for '+month+': '+decision+' · Your category cutoff: '+fullDate(facts.cutoff)+'.'
      : pending ? 'USCIS has not yet confirmed which chart applies for this month.' : 'We could not verify the USCIS chart choice.'
    : s.path==='consular'
      ? 'The State Department’s Dates for Filing chart shows when the National Visa Center (NVC) may request documents. Follow the NVC instructions sent for your case. The Final Action Dates chart shows when visa numbers may be available.'
      : 'The Dates for Filing chart covers the filing or document stage. The Final Action Dates chart shows when visa numbers may be available.';
  const why=s.path==='adjustment' && facts.kind
    ? 'Each month, USCIS selects a filing chart for '+groups[s.pref_group].toLowerCase()+' adjustment of status cases.'
    : '';
  const cutoffKey='C means Current (no date cutoff). U means Unavailable (no visa numbers for this entry). If the chart shows a date, your priority date must be strictly earlier than the cutoff. The cutoff date itself does not count.';
  const textNotes=[facts.exception,...(facts.notes ?? ['We could not verify the State Department’s notes for this row.'])].filter(Boolean);
  const checked=['Bulletin Watch checked the State Department bulletin on '+verifiedTime(e.verifiedAt ?? checkedAt)+'.'];
  if(facts.decision) checked.push('We checked the USCIS filing chart on '+verifiedTime(facts.decision.verifiedAt)+'.');
  else if(pending) checked.push('We checked the USCIS announcement on '+verifiedTime(pending.verifiedAt)+'.');
  const links=[['Official State Department Visa Bulletin',e.source],['Official USCIS filing charts',facts.decision?.source ?? pending?.source ?? uscisUrl]];
  if(comparison && comparison.source!==e.source) links.push(['Previous bulletin',comparison.source]);
  links.push(['Manage preferences',origin+'/manage/#preferences/'+token],['Unsubscribe',origin+'/manage/#unsubscribe/'+token]);
  const label=example?'EXAMPLE DATA · Bulletin Watch':'Bulletin Watch';
  const linkNotice='Keep your preferences and unsubscribe links private. They expire after 90 days. To request a new link, choose “Manage alerts” on Bulletin Watch.';
  const independence='Bulletin Watch is independent of USCIS and the U.S. Department of State.';
  const table=comparison && rows.some(row=>row[1]!=='Not verified') ? [headings,...rows]
    : [['Chart',headings[2]],...rows.map(row=>[row[0],row[2]])];
  const body=[label,'What changed for my selection?',sentence,info.map(pair=>pair.join(': ')).join('\n'),
    table.map(r=>r.join(' | ')).join('\n'),cutoffKey,guidance,why,...textNotes,checked.join('\n'),
    links.map(pair=>pair.join(': ')).join('\n'),linkNotice,independence].filter(Boolean).join('\n\n');
  const cells=(row:string[],header=false)=>row.map((v,i)=>{
    const tag=header||i===0?'th':'td';
    const scope=header?' scope="col"':i===0?' scope="row"':'';
    return '<'+tag+scope+' style="border-bottom:1px solid #cfc9bf;text-align:left;vertical-align:top;padding:8px 4px">'+escape(v)+'</'+tag+'>';
  }).join('');
  const html='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+escape(subject)+'</title></head>'+
    '<body style="margin:0;background:#faf8f3;color:#282323;font:16px/1.5 Arial,sans-serif"><main style="max-width:620px;margin:auto;padding:18px">'+
    '<div style="border-top:4px solid #682b3b;padding-top:12px;color:#682b3b;font-weight:bold">'+escape(label)+'</div><h1 style="font:30px/1.15 Georgia,serif">What changed for my selection?</h1><p>'+escape(sentence)+'</p>'+
    info.map(([k,v])=>'<div><strong>'+escape(k)+'</strong> · '+escape(v)+'</div>').join('')+
    '<table style="width:100%;border-collapse:collapse;margin:18px 0;font-size:15px"><thead><tr>'+cells(table[0],true)+'</tr></thead><tbody>'+table.slice(1).map(r=>'<tr>'+cells(r)+'</tr>').join('')+'</tbody></table>'+
    '<p>'+escape(cutoffKey)+'</p><p style="padding:12px;border-left:4px solid #682b3b;background:#f0e9e2"><strong>'+escape(guidance)+'</strong></p>'+
    [why,...textNotes].filter(Boolean).map(n=>'<p>'+escape(n)+'</p>').join('')+'<footer style="border-top:1px solid #cfc9bf;padding-top:10px;font-size:14px">'+
    checked.map(t=>'<div>'+escape(t)+'</div>').join('')+'<p>'+links.map(([title,url])=>'<a style="color:#682b3b" href="'+escape(url)+'">'+escape(title)+'</a>').join(' · ')+'</p><p>'+escape(linkNotice)+'</p><p>'+escape(independence)+'</p></footer></main></body></html>';
  return {subject,body,html};
}
