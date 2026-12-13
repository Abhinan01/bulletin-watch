import { filingChartLabel } from './bulletin.ts';

// Keep the layout readable with only inline styles. Responsive and dark styles
// enhance the same content where the recipient's email client supports them.
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]!));

const css = `
  @media only screen and (max-width:600px) {
    .canvas { padding:0 !important }
    .inset { padding-left:18px !important; padding-right:18px !important }
    .brand { font-size:19px !important }
    .example { font-size:10px !important; letter-spacing:1px !important }
    .title { font-size:25px !important }
    .summary { font-size:16px !important; line-height:24px !important }
    .detail { display:block !important; width:auto !important; padding:0 0 8px !important }
    .key { display:block !important; width:auto !important; font-size:13px !important; padding:0 !important }
    .chart-head { display:none !important }
    .charts, .charts tbody, .charts tr { display:block !important; width:100% !important }
    .chart-name, .chart-change { display:block !important; width:auto !important; border:0 !important }
    .chart-name { padding:14px 0 8px !important; font-size:16px !important }
    .uscis-marker { display:inline-block !important; margin:0 0 0 10px !important }
    .chart-change { padding:7px 0 12px !important; border-bottom:1px solid #d1d9e5 !important }
    .chart-date { display:inline-block !important; width:50% !important; padding:8px !important;
      border:0 !important; box-sizing:border-box !important; font-size:16px !important }
    .single { width:100% !important }
    .period { display:block !important; font-size:13px !important; line-height:18px !important; margin-bottom:2px !important }
    .verified { display:block !important; width:auto !important; text-align:left !important }
    .stamp { padding-bottom:8px !important }
  }
  @media (prefers-color-scheme:dark) {
    .page { background-color:#0c1016 !important }
    .sheet { background-color:#12161c !important; color:#f2f5fb !important }
    .ink { color:#f2f5fb !important }
    .muted { color:#afbbce !important }
    .accent { color:#9dc1ff !important }
    .wash { background-color:#1e304a !important }
    .line { border-color:#344154 !important }
    .guide { border-left-color:#91b9f7 !important }
  }`;

// The three strokes of the masthead are HTML, so blocking images hides nothing.
const mark = [17, 24, 19].map(width =>
  '<div style="width:' + width + 'px;height:5px;line-height:0;font-size:0;background-color:#91b9f7;margin:2px 0;border-right:4px solid #102955;border-top-right-radius:5px">&nbsp;</div>'
).join('');

export const independence = 'Bulletin Watch is independent of USCIS and the U.S. Department of State.';

export function emailLayout(subject: string, content: string, footer: string, example = false) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(subject)}</title><style>${css}</style></head>
<body class="page" style="margin:0;padding:0;background-color:#edf1f6;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td align="center" class="canvas" style="padding:24px 0">
<!--[if mso]><table role="presentation" width="680" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
<table role="presentation" class="sheet" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:680px;background-color:#ffffff;color:#101d34;font:16px/1.5 Arial,Helvetica,sans-serif;text-align:left">
<tr><td class="inset" bgcolor="#102955" style="padding:17px 32px;background-color:#102955">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td width="34" aria-hidden="true" style="vertical-align:middle">${mark}</td>
<td class="brand" style="font:bold 22px/28px Arial,sans-serif;letter-spacing:-.6px;color:#ffffff">Bulletin Watch</td>
${example ? '<td class="example" style="text-align:right;color:#c9dcff;font:bold 11px/16px Arial,sans-serif;letter-spacing:1.4px">EXAMPLE DATA</td>' : ''}
</tr></table></td></tr>
<tr><td class="inset ink" style="padding:26px 32px 22px;color:#101d34;overflow-wrap:anywhere">${content}</td></tr>
<tr><td class="inset muted line" style="padding:18px 32px 22px;border-top:1px solid #d1d9e5;color:#506078;font-size:13px;line-height:20px">
${footer}<p style="margin:10px 0 0">${independence}</p></td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
}

export function title(text: string) {
  return `<h1 class="title ink" style="margin:0 0 10px;color:#101d34;font:bold 30px/1.2 Arial,sans-serif;letter-spacing:-.8px">${escapeHtml(text)}</h1>`;
}

export function emailLink(label: string, target: string) {
  return `<a class="accent" href="${escapeHtml(target)}" style="color:#114ecb;text-decoration:underline;text-underline-offset:3px">${escapeHtml(label)}</a>`;
}

export function details(pairs: string[][]) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:15px;line-height:21px">${pairs.map(([key,value]) =>
    `<tr><td class="key muted" width="180" style="padding:3px 0;vertical-align:top;color:#506078;font-size:14px">${escapeHtml(key)}</td>
    <td class="detail ink" style="padding:3px 0;vertical-align:top;color:#101d34">${escapeHtml(value)}</td></tr>`
  ).join('')}</table>`;
}

export function chartTable([head, ...rows]: string[][], markedChart?: string) {
  const single = head.length === 2;
  const cells = (row: string[], header = false) => row.map((text,i) => {
    const name = i === 0, movement = !single && i === 3, current = i === (single ? 1 : 2);
    const tag = header || name ? 'th' : 'td';
    const scope = header ? ' scope="col"' : name ? ' scope="row"' : '';
    const position = name ? 'chart-name' : movement ? 'chart-change' : 'chart-date';
    const color = current ? 'accent wash' : header || movement ? 'muted' : 'ink';
    const size = header ? 13 : name || movement ? 14 : 15;
    const padding = header ? '10px' : '15px';
    const style = 'padding:' + padding + ' ' + (name ? '6px ' + padding + ' 0' : '8px') +
      ';text-align:left;border-bottom:1px solid #d1d9e5;vertical-align:middle;font-size:' + size +
      'px;line-height:20px;font-weight:' + (header || name || current ? 'bold' : 'normal') + ';color:' +
      (current ? '#114ecb;background-color:#edf3ff' : header || movement ? '#506078' : '#101d34');
    // Corrections compare one month, already named in the heading. Short labels
    // keep the original and corrected dates aligned on narrow screens.
    const period = !header && !name && !movement
      ? `<span class="period" style="display:none;mso-hide:all;font-weight:normal">${escapeHtml(head[i].split(' · ')[0])}</span>` : '';
    const marker = name && !header && text === markedChart
      ? `<span class="uscis-marker accent" style="display:block;margin-top:2px;color:#114ecb;font-size:13px;line-height:18px"><span aria-hidden="true">→ </span>${escapeHtml(filingChartLabel)}</span>`
      : '';
    return `<${tag}${scope} class="${position} ${color} line${single ? ' single' : ''}" style="${style}">${period}${escapeHtml(text)}${marker}</${tag}>`;
  }).join('');
  return `<table class="charts line" width="100%" cellpadding="0" cellspacing="0" aria-label="Visa Bulletin cutoffs" style="margin:16px 0;border-collapse:collapse;border-top:2px solid #102955;font-variant-numeric:tabular-nums">
<thead class="chart-head"><tr>${cells(head,true)}</tr></thead>
<tbody>${rows.map(row => '<tr>' + cells(row) + '</tr>').join('')}</tbody></table>`;
}
