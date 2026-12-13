import { category, chartNames, countries, filingChartLabel, isoCutoff, monthName, paths, selectionFacts, uscisUrl, type Edition, type Selection } from './bulletin.ts';
import { chartTable, details, emailLayout, emailLink, escapeHtml, independence, title } from './mail-layout.ts';
import { eventFor } from './changes.ts';

export function fullDate(raw?:string) {
  if (raw==='C') return 'Current';
  if (raw==='U') return 'Unavailable';
  const iso=raw && isoCutoff(raw);
  return iso ? new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(iso)) : 'Not verified';
}

// Use the chart after applying any category or cutoff exception for this edition.
export function uscisGuide(month: string, category: string, facts: ReturnType<typeof selectionFacts>) {
  if (!facts.kind) return;
  const status = facts.cutoff === 'C' || facts.cutoff === 'U';
  const verified = status || !!(facts.cutoff && isoCutoff(facts.cutoff));
  const choice = 'For ' + category + ' in ' + month + ', USCIS ' +
    (facts.finalException ? 'also allows ' : 'uses ') + chartNames[facts.kind] + '.';
  const entry = !verified ? 'We could not verify your cutoff.'
    : (status ? 'Your entry is ' : 'Your cutoff is ') + fullDate(facts.cutoff) + '.';
  return { choice, entry, marked: verified ? facts.kind : undefined };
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
const verifiedTime = (iso: string) => new Date(iso).toUTCString().slice(5,22) + ' UTC';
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
    if(facts.kind) summary=(facts.finalException?'USCIS also allows ':'USCIS confirmed ')+decision+' for '+selectionLabel+' in '+month;
    else if(pending) summary='USCIS reported that its '+month+' filing chart is pending for '+selectionLabel;
    else summary='We could not verify the '+month+' USCIS chart choice for '+selectionLabel;
    summary+=', and ';
  }
  const sentence=summary+changes+'.';
  const headings = ['Chart', correction ? 'Original · ' + month : prevMonthName,
    correction ? 'Corrected · ' + month : month, 'Change'];
  const info=[
    ['Visa category',s.category+' · '+categoryName],
    ['Country of chargeability',s.manual?'You chose a chart column directly':country],
    ['Official chart column',facts.filing.column===facts.final.column?facts.final.column ?? 'Not verified':'Filing: '+(facts.filing.column ?? 'Not verified')+' · Final action: '+(facts.final.column ?? 'Not verified')],
    ['Processing path',paths[s.path]]
  ];
  const guide = uscisGuide(month, s.category, facts);
  const guidance=s.path==='adjustment'
    ? guide
      ? guide.choice + ' ' + guide.entry
      : pending ? 'USCIS has not yet confirmed which chart applies for this month.' : 'We could not verify the USCIS chart choice.'
    : s.path==='consular'
      ? 'The State Department’s Dates for Filing chart shows when the National Visa Center (NVC) may request documents. Follow the NVC instructions sent for your case. The Final Action Dates chart shows when visa numbers may be available.'
      : 'The Dates for Filing chart covers the filing or document stage. The Final Action Dates chart shows when visa numbers may be available.';
  const cutoffKey = 'Your priority date must be strictly earlier than a dated cutoff. An exact match does not count. C means Current (no date cutoff). U means Unavailable (no visa numbers for this entry).';
  const notes = [facts.exception, ...(facts.notes ?? ['We could not verify the State Department’s notes for this row.'])].filter(Boolean);
  const sources = [
    ['State Department Visa Bulletin', e.source, verifiedTime(e.verifiedAt ?? checkedAt)],
    ['USCIS filing charts', facts.decision?.source ?? pending?.source ?? uscisUrl,
      facts.decision ? verifiedTime(facts.decision.verifiedAt) : pending ? verifiedTime(pending.verifiedAt) : '']
  ];
  if (comparison && comparison.source !== e.source) {
    sources.push(['Previous bulletin', comparison.source, '']);
  }
  const links = [['Manage preferences', origin + '/manage/#preferences/' + token],
    ['Unsubscribe', origin + '/manage/#unsubscribe/' + token]];
  const linkNotice = 'These private links expire after 90 days. To request a new one, select “Manage alerts” on Bulletin Watch.';
  const table = comparison && rows.some(row => row[1] !== 'Not verified') ? [headings, ...rows]
    : [['Chart', month], ...rows.map(row => [row[0], row[2]])];
  const markedChart = guide?.marked && chartNames[guide.marked];
  const textTable = table.map(([chart, ...cells]) =>
    [chart === markedChart ? chart + ' [' + filingChartLabel + ']' : chart, ...cells].join(' | ')
  ).join('\n');
  const heading = correction ? month + ' bulletin correction' : followup ? month + ' USCIS chart update' : month + ' Visa Bulletin';
  const label = example ? 'EXAMPLE DATA · Bulletin Watch' : 'Bulletin Watch';
  const body = [label, heading, sentence, info.map(pair => pair.join(': ')).join('\n'),
    textTable, guidance, ...notes, cutoffKey,
    sources.map(([name,url,time]) => name + (time ? ' · Checked ' + time : '') + '\n' + url).join('\n'),
    links.map(pair => pair.join(': ')).join('\n'), linkNotice, independence].filter(Boolean).join('\n\n');

  const content = `${title(heading)}
<p class="summary" style="margin:0 0 18px;font-size:17px;line-height:26px">${escapeHtml(sentence)}</p>
${details(info)}
${chartTable(table, markedChart)}
<div class="guide wash" style="padding:13px 16px;border-left:3px solid #1d56ca;background-color:#edf3ff;font-size:15px;line-height:22px">
<strong class="accent" style="color:#114ecb">${escapeHtml(guidance)}</strong></div>
${notes.map(note => '<p style="margin:12px 0 0;font-size:15px">' + escapeHtml(note) + '</p>').join('')}
<p class="muted" style="margin:16px 0 0;color:#506078;font-size:14px;line-height:21px">${escapeHtml(cutoffKey)}</p>`;
  const footer = `<table width="100%" role="presentation" cellpadding="0" cellspacing="0" style="font-size:14px;line-height:22px">
${sources.map(([name,url,time]) => `<tr><td class="verified" style="padding:2px 0">${emailLink(name,url)}</td>
<td class="verified stamp muted" style="padding:2px 0;text-align:right;color:#506078;font-size:13px">${time ? 'Checked ' + escapeHtml(time) : ''}</td></tr>`).join('')}
</table>
<p class="line" style="margin:14px 0 6px;border-top:1px solid #d1d9e5;padding-top:14px;font-size:14px;font-weight:bold">${links.map(([name,url]) => emailLink(name,url)).join(' &nbsp; · &nbsp; ')}</p>
<p style="margin:0">${escapeHtml(linkNotice)}</p>`;
  return { subject, body, html: emailLayout(subject, content, footer, example) };
}

// Subscription emails use the same header and typography as bulletin alerts.
// Opening a private link only displays the site's confirmation or management page.
export function renderSubscriptionEmail(
  event: 'confirm' | 'manage', selection: Selection, origin: string, token: string
) {
  const confirming = event === 'confirm';
  const subject = confirming ? 'Confirm your Bulletin Watch subscription' : 'Manage your Bulletin Watch alerts';
  const heading = confirming ? 'Confirm your email alerts' : 'Manage your alerts';
  const area = selection.manual ? selection.area : countries.get(selection.area) ?? selection.area;
  const description = [selection.category, area, paths[selection.path]].join(' · ');
  const intro = confirming ? 'You requested email alerts for this selection.' : 'You have an active subscription for this selection.';
  const instruction = confirming
    ? 'Open the link and select “Confirm email alerts” within 48 hours of your request.'
    : 'You can change your selection or delete all subscriptions for this email address.';
  const extra = confirming
    ? 'You’ll receive each new monthly bulletin, even if your dates stay the same, and updates that affect your selection. You can unsubscribe from any alert.'
    : 'To stop alerts for just this selection, open the unsubscribe link and select “Unsubscribe”.';
  const notice = confirming
    ? 'If you didn’t request these alerts, ignore this email. Alerts start only after you confirm.'
    : 'These private links expire after 90 days. If you didn’t request this email, ignore it. Your preferences will stay the same.';
  const link = (action: string) => origin + '/manage/#' + action + '/' + token;
  const primary = confirming ? 'Review and confirm' : 'Manage preferences';
  const href = link(confirming ? 'confirm' : 'preferences');
  const body = ['Bulletin Watch', heading, intro, description, instruction, primary + '\n' + href, extra,
    confirming ? '' : 'Unsubscribe\n' + link('unsubscribe'), notice, independence].filter(Boolean).join('\n\n');
  const content = `${title(heading)}
<p style="margin:0 0 12px">${escapeHtml(intro)}</p>
<p class="wash ink" style="margin:0 0 16px;padding:14px;background-color:#edf3ff;font-size:15px;font-weight:bold">${escapeHtml(description)}</p>
<p style="margin:0 0 14px">${escapeHtml(instruction)}</p>
<a href="${escapeHtml(href)}" style="display:inline-block;background-color:#1d56ca;color:#ffffff;border:12px solid #1d56ca;border-radius:3px;font-size:16px;line-height:22px;font-weight:bold;text-decoration:none">${escapeHtml(primary)}</a>
<p style="margin:16px 0 0;font-size:15px">${escapeHtml(extra)}</p>
${confirming ? '' : '<p style="margin:8px 0 0">' + emailLink('Unsubscribe',link('unsubscribe')) + '</p>'}`;
  return { subject, body, html: emailLayout(subject, content, escapeHtml(notice)) };
}
