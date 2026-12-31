/**
 * Suspension and expulsion letters. PURE: the letter is built where it is
 * shown, from what was typed, and never stored — a stored copy sat under
 * public/, where anyone with the address could read it.
 */
export interface StatusLetter {
  action: 'suspend' | 'expel';
  studentName: string;
  admissionNo?: string;
  className?: string;
  date: string;
  /** Suspension start, or the day an expulsion takes effect. */
  from?: string;
  returnDate?: string;
  reason?: string;
  permanent?: boolean;
  school: { name: string; address?: string; logoUrl?: string; signatory?: string };
}

const esc = (v?: string): string =>
  (v ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] as string));

/** The letter's sentences, shared by the page and the plain-text version. */
function sentences(l: StatusLetter): string[] {
  const who = `${l.studentName} (Admission No: ${l.admissionNo || '—'})`;
  const what = l.action === 'suspend' ? 'suspended' : 'expelled';
  return [
    'Dear Parent/Guardian,',
    `This is to inform you that ${who} has been ${what}${l.from ? ` effective ${l.from}` : ''}`
      + `${l.action === 'suspend' && l.returnDate ? ` and is expected to return on ${l.returnDate}` : ''}.`,
    `Reason: ${l.reason || 'Not specified'}`,
    ...(l.action === 'suspend'
      ? ['Please ensure the learner observes the suspension conditions and returns on the stipulated date.']
      : l.permanent ? ['This expulsion is permanent; the learner is barred from returning.'] : []),
  ];
}

export const statusLetterTitle = (l: StatusLetter): string => (l.action === 'suspend' ? 'Notice of Suspension' : 'Notice of Expulsion');

/** For WhatsApp and email. */
export const statusLetterText = (l: StatusLetter): string =>
  [l.school.name, l.date, statusLetterTitle(l), ...sentences(l), l.school.signatory || 'Headteacher'].join('\n\n');

export function statusLetterHtml(l: StatusLetter): string {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>${esc(statusLetterTitle(l))}</title>
<style>
  body { font-family: Arial, Helvetica, sans-serif; color:#111; background:#fff; padding:40px; }
  .header { display:flex; align-items:center; gap:16px; margin-bottom:24px; }
  .logo { width:72px; height:72px; object-fit:contain; }
  .school { font-size:18px; font-weight:700; }
  .address { font-size:12px; color:#555; }
  .date { margin-left:auto; font-size:13px; color:#333; }
  .content { font-size:15px; line-height:1.6; }
  h2 { text-align:center; }
  .signature { margin-top:72px; border-top:1px solid #999; width:220px; text-align:center; padding-top:8px; color:#444; }
</style>
</head>
<body>
  <div class="header">
    ${l.school.logoUrl ? `<img src="${esc(l.school.logoUrl)}" class="logo" alt="" />` : ''}
    <div><div class="school">${esc(l.school.name)}</div><div class="address">${esc(l.school.address)}</div></div>
    <div class="date">${esc(l.date)}</div>
  </div>
  <div class="content">
    <p>To the parent/guardian of <strong>${esc(l.studentName)}</strong>${l.className ? `, ${esc(l.className)}` : ''}</p>
    <h2>${esc(statusLetterTitle(l))}</h2>
    ${sentences(l).map(s => `<p>${esc(s)}</p>`).join('\n    ')}
    <div class="signature">${esc(l.school.signatory || 'Headteacher')}</div>
  </div>
</body>
</html>`;
}
