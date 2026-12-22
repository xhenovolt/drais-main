import { it } from 'node:test';
import assert from 'node:assert/strict';
import { toCsv } from '../export/reportOutput.ts';

it('CSV keeps numbers, quotes commas, and never lets a name run as a formula', () => {
  const c = (v) => ({ v, s: String(v) });
  assert.equal(toCsv(['School', 'A, B'], [{ title: 'T', head: ['Name', 'Days', 'Rate'], rows: [[c('=1+1'), c(-3), { ...c(50), pct: true }], [c('Okello "Jo"'), c(null), c(null)]] }]),
    'School\r\n"A, B"\r\n\r\nT\r\nName,Days,Rate (%)\r\n\'=1+1,-3,50\r\n"Okello ""Jo""",,');
});
