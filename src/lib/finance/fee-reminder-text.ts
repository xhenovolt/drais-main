/** The words of a fee reminder. Kept to one SMS (160 characters) by shortening names, never the amount. */
export function feeReminderText(learner: string, balance: number, school: string, currency = 'UGX'): string {
  const amount = `${currency} ${Math.round(balance).toLocaleString('en-US')}`;
  const words = (l: string, s: string) => `Dear parent, ${l} has a fees balance of ${amount} at ${s}. Please pay or contact the school office. Thank you.`;
  const plain = (v: string) => v.replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();
  const l = plain(learner).slice(0, 40);
  const s = plain(school);
  return words(l, s.slice(0, Math.max(10, 160 - words(l, '').length)).trim());
}
