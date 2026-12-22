/** Excel, CSV and print output for any report table. Browser only. Printing also gives "Save as PDF". */
export interface Cell { /** goes to Excel/CSV */ v: string | number | null; /** shown on screen and paper */ s: string; /** v is a percentage */ pct?: boolean }
export interface ReportTable { title?: string; head: string[]; rows: Cell[][] }

/** A name typed as "=..." must stay text when a spreadsheet opens the CSV. */
const csvCell = (v: Cell['v']) => {
  if (typeof v === 'number') return String(v);
  const s = String(v ?? ''), safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
/** 52.6 under "Missed" is unclear in a spreadsheet, so percentage columns say so. */
const fileHead = (t: ReportTable) => t.head.map((h, i) => (t.rows[0]?.[i]?.pct ? `${h} (%)` : h));
export function toCsv(heading: string[], tables: ReportTable[]): string {
  const line = (xs: Cell['v'][]) => xs.map(csvCell).join(',');
  return [...heading.map((h) => line([h])), ...tables.flatMap((t) => ['', ...(t.title ? [line([t.title])] : []), line(fileHead(t)), ...t.rows.map((r) => line(r.map((c) => c.v)))])].join('\r\n');
}
export function downloadCsv(filename: string, heading: string[], tables: ReportTable[]) {
  const url = URL.createObjectURL(new Blob([`\uFEFF${toCsv(heading, tables)}`], { type: 'text/csv;charset=utf-8' }));
  Object.assign(document.createElement('a'), { href: url, download: `${filename}.csv` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export async function downloadExcel(filename: string, heading: string[], tables: ReportTable[]) {
  const XLSX = await import('xlsx');
  const book = XLSX.utils.book_new();
  tables.forEach((t, i) => {
    const sheet = XLSX.utils.aoa_to_sheet([...heading.map((h) => [h]), ...(t.title ? [[t.title]] : []), [], fileHead(t), ...t.rows.map((r) => r.map((c) => c.v))]);
    sheet['!cols'] = t.head.map((h, c) => ({ wch: Math.min(40, Math.max(h.length + 4, ...t.rows.map((r) => String(r[c].v ?? '').length)) + 2) }));
    // Sheet names: 31 characters, none of \ / ? * [ ] :
    XLSX.utils.book_append_sheet(book, sheet, `${i + 1} ${(t.title ?? heading[1] ?? '').replace(/[\\/?*[\]:]/g, ' ')}`.trim().slice(0, 31));
  });
  XLSX.writeFile(book, `${filename}.xlsx`);
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
interface PageOptions { lang: string; landscape?: boolean }
/** Prints from a hidden frame, so the menus and buttons of the app never reach the paper. */
function printPage(title: string, css: string, body: string, o: PageOptions) {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden';
  frame.srcdoc = `<!doctype html><html lang="${o.lang}" dir="${o.lang === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
    @page{size:A4${o.landscape ? ' landscape' : ''};margin:12mm}*{box-sizing:border-box}body{margin:0;font-family:Inter,"Noto Naskh Arabic",Tahoma,Arial,sans-serif;color:#0f172a;-webkit-print-color-adjust:exact;print-color-adjust:exact}${css}</style></head><body>${body}</body></html>`;
  frame.onload = () => { // fires after the logo has loaded (or failed)
    const w = frame.contentWindow!;
    w.onafterprint = () => setTimeout(() => frame.remove(), 500);
    w.focus(); w.print();
  };
  document.body.appendChild(frame);
}

export function printTables(heading: string[], tables: ReportTable[], notes: string[], o: PageOptions) {
  const [school, title, ...rest] = heading;
  printPage(title, `h1{font-size:18px;margin:0}h2{font-size:15px;margin:4px 0}h3{font-size:13px;margin:14px 0 4px}p{font-size:11px;margin:3px 0;color:#475569}
    header{text-align:center;border-bottom:1px solid #cbd5e1;padding-bottom:8px;margin-bottom:8px}table{width:100%;border-collapse:collapse;font-size:11px}
    th,td{border:1px solid #cbd5e1;padding:4px 6px;text-align:start}th{background:#f1f5f9}thead{display:table-header-group}tr{break-inside:avoid}`,
  `<header><h1>${esc(school)}</h1><h2>${esc(title)}</h2>${rest.map((r) => `<p>${esc(r)}</p>`).join('')}</header>${tables.map((t) => `${t.title ? `<h3>${esc(t.title)}</h3>` : ''}<table><thead><tr>${t.head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${t.rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c.s)}</td>`).join('')}</tr>`).join('')}</tbody></table>`).join('')}${notes.map((n) => `<p>${esc(n)}</p>`).join('')}`, o);
}

export interface Certificate { title: string; name: string; group: string; text: string }
export function printCertificates(c: { school: string; logo: string; motto: string; intro: string; date: string; signatures: string[] }, list: Certificate[], o: PageOptions) {
  printPage(list[0]?.title ?? '', `section{height:184mm;border:3px double #4338ca;outline:1px solid #a5b4fc;outline-offset:-10px;padding:14mm 20mm;text-align:center;display:flex;flex-direction:column;align-items:center;break-after:page;break-inside:avoid;overflow:hidden}
    section:last-child{break-after:auto}img{height:22mm;max-width:60mm;object-fit:contain}h1{font-size:26px;margin:4mm 0 0}small{font-size:12px;color:#475569}h2{font-size:32px;color:#4338ca;margin:8mm 0 5mm}
    p{font-size:17px;margin:2mm 0;max-width:210mm}b{display:block;font-size:34px;margin:2mm 0;border-bottom:1px solid #94a3b8;padding:0 12mm 2mm}footer{margin-top:auto;width:100%;display:flex;justify-content:space-between;font-size:13px}footer span{border-top:1px solid #0f172a;padding-top:2mm;min-width:55mm}`,
  list.map((x) => `<section>${c.logo ? `<img src="${esc(c.logo)}" alt="" onerror="this.remove()">` : ''}<h1>${esc(c.school)}</h1><small>${esc(c.motto)}</small><h2>${esc(x.title)}</h2><p>${esc(c.intro)}</p><b>${esc(x.name)}</b><small>${esc(x.group)}</small><p>${esc(x.text)}</p><footer>${[...c.signatures, c.date].map((s) => `<span>${esc(s)}</span>`).join('')}</footer></section>`).join(''), { ...o, landscape: true });
}
