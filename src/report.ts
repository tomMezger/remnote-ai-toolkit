import { Tree, audit, progress, required } from './domain.js';
import type { Row } from './model.js';

const escape = (s:string) => s.replaceAll('&','&amp;').replaceAll('<','&lt;')
  .replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const date = (value:string|null) => value?.replace('T',' ').slice(0,16) ?? '—';

const css = `
*{box-sizing:border-box}
body{margin:0;background:#f4f6f7;color:#152735;font:16px/1.45 'Segoe UI',system-ui,sans-serif}
main{width:min(1140px,94%);margin:0 auto 80px}
header,.flex,.counts,.compare,li{display:flex;align-items:center}
header{margin:0 auto 22px;justify-content:space-between;padding:16px 0;border-bottom:1px solid #d5dee3}
.brand{font-size:18px;font-weight:650;letter-spacing:-.3px;display:flex;gap:12px;align-items:center}
.logo{display:inline-grid;place-items:center;background:#12675d;border-radius:8px;color:white;width:33px;height:33px;font-size:22px}
small,.pill,.heading,th{font-size:12px;font-weight:650;letter-spacing:1.2px;text-transform:uppercase}
small,.muted,.heading,th{color:#536a77}
h1,h2,p{margin:0}h1{font-size:36px;letter-spacing:-1.1px;line-height:1.24;margin:6px 0 16px}
h2{font-size:24px;letter-spacing:-.6px;line-height:1.3;margin:10px 0 6px}
.counts{padding:10px 0;border:1px solid #d7dfe3;background:white;border-radius:12px}
.counts div{flex:1;padding:2px 24px;color:#425867;border-right:1px solid #d7dfe3;display:flex;gap:12px;align-items:center}
.counts div:last-child{border:0}.counts b{font-weight:620;font-size:29px;letter-spacing:-1px;color:#182f3f}
article{padding:22px 30px;border-radius:14px;background:white;border:1px solid #d7dfe3;margin:16px 0;break-inside:avoid}
.flex{justify-content:space-between;gap:12px;flex-wrap:wrap}
.pill{display:inline-block;padding:5px 10px;border-radius:6px;background:#d9f3ea;color:#116149}
.skipped{background:#fff0d9;color:#94530e}.quiet{background:#ecf0f3;color:#4a6270}
code{font:13px/1.5 Consolas,monospace;color:#546876}
.compare{margin:22px 0 6px;gap:24px;align-items:start}
section{min-width:0;flex:1}
ol{list-style:none;padding:0;margin:9px 0}
li{font-size:16px;gap:12px;min-height:44px;background:#f3f6f8;border-radius:7px;margin:5px 0;padding:9px 13px}
li span{flex:1;min-width:0}li b{font:14px Consolas,monospace;color:#60727d}
li.extra{background:#fff3e4;color:#74400b}
section+section li.extra{background:#e5f6f0;color:#155d4c}
li em{font-size:12px;font-weight:600;font-style:normal}
.reason{padding:14px 18px;background:#fcf4e5;border-radius:7px;color:#774513;margin:12px 0 0}
.trace{border-top:1px solid #e4e9ec;margin-top:10px;padding-top:16px}
summary{font-size:15px;font-weight:600;cursor:pointer}
table{width:100%;text-align:left;border-collapse:collapse;font-size:14px;margin-top:12px}
th,td{border-bottom:1px solid #e3e9ec;padding:10px 14px 10px 0}
td:last-child,th:last-child{padding-right:0}
.scroll{overflow:auto}article,header,li,h1{overflow-wrap:anywhere}
@media(max-width:850px){.counts{flex-wrap:wrap}.counts div{flex-basis:50%;border:0;padding:2px 14px}.compare{display:block}section+section{margin-top:16px}h1{font-size:28px}article{padding:20px}header{gap:20px}header small{text-align:right}}
@media print{body{background:white}article{break-inside:avoid}.counts,li{-webkit-print-color-adjust:exact}}
`;

function cards(row:Row) {
  return `<details class="trace" open><summary>Card identity and reviews</summary>
    <div class="scroll"><table><thead><tr><th>Card ID</th><th>Direction</th><th>Reviews</th>
    <th>Last reviewed · UTC</th><th>Next due · UTC</th></tr></thead><tbody>${
      required(row.cards).map(card => {
        const c = progress(card);
        return `<tr><td><code>${escape(c.id)}</code></td><td>${escape(typeof c.type === 'string' ? c.type : 'cloze')}</td>
          <td>${c.repetitions ?? '—'}${c.incomplete ? ' (incomplete)' : ''}</td>
          <td>${date(c.lastReviewed)}</td><td>${date(c.due)}</td></tr>`;
      }).join('')
    }</tbody></table></div></details>`;
}

// This is a static local document. Never interpret note text as HTML or Markdown.
export function report(tree:Tree, root:string, example=false) {
  const questions = tree.walk(root).filter(r => r.cards?.length);
  const items = questions.map(row => ({row,check:audit(tree,row)}));
  const changes = items.filter(x => x.check.state === 'change');
  const skips = items.filter(x => x.check.state === 'skipped');
  const ordered = items.filter(x => x.check.state === 'ordered').length;
  function list(title:string, ids:string[]) {
    return `<section><div class="heading">${title}</div><ol>${ids.map((id,i) => {
      const row = tree.one(id), detail = row.marks?.extra;
      return `<li class="${detail ? 'extra' : ''}" title="${escape(id)}"><b>${i+1}</b>
        <span>${escape(row.text || '(empty)')}${row.children.length ? ' (+' + row.children.length + ' nested)' : ''}</span>
        <em>${detail ? 'Detail' : row.marks?.item ? 'Answer' : 'Other'}</em></li>`;
    }).join('')}</ol></section>`;
  }
  const body = [...changes, ...skips].map(({row,check}) => {
    const skipped = check.state === 'skipped';
    return `<article><div class="flex">
      <span class="pill ${skipped ? 'skipped' : ''}">${skipped ? 'Review manually' : 'Reorder details'}</span>
      <code>Rem · ${escape(row.id)}</code></div>
      <h2>${escape(row.text || '(empty question)')}</h2>
      <p class="muted">${escape(tree.path(row).join('  /  '))}</p>
      <div class="compare">${list('Current order',row.children)}
      ${skipped ? `<section><div class="heading">Why this was skipped</div>${check.reasons.map(r =>
        `<p class="reason"><strong>${escape(tree.one(r.id).text || r.id)}</strong><br>${r.reason === 'hint prefix without verified detail'
          ? 'This looks like a hint, but RemNote has not marked it as an extra detail.' : escape(r.reason)}</p>`
        ).join('')}</section>` : list('Proposed order',required(check.target))}</div>
      ${cards(row)}</article>`;
  }).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Order preview · RemNote AI Toolkit</title><style>${css}</style></head>
    <body><main><header><span class="brand"><span class="logo">⇅</span>RemNote AI Toolkit</span>
    <small>${example ? 'Sample data' : 'Local snapshot'} &nbsp; / &nbsp; Read only</small></header>
    <small>Order preview</small><h1>${escape(tree.one(root).text || root)}</h1>
    <div class="counts"><div><b>${questions.length}</b> Questions</div><div><b>${changes.length}</b> To reorder</div>
    <div><b>${skips.length}</b> Skipped</div><div><b>${ordered}</b> In order</div>
    <div><b>${items.length - changes.length - skips.length - ordered}</b> Other</div></div>
    ${body || '<article>No order issues found.</article>'}
    <p class="muted">Other questions fall outside the multiline check.
    Only proposed changes and skipped questions are listed. No Rems were modified.</p>
    </main></body></html>`;
}
