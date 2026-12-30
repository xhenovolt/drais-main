// EgoSMS, built from developers.pahappa.com: refusals answer HTTP 200, and an unclear answer is never sent again.
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EGOSMS_URLS, readEgoSmsReport } from '../egosms.ts';
import { SMS_PROVIDER_ADAPTERS } from '../providers.ts';

const ego = SMS_PROVIDER_ADAPTERS.egosms; const login = { username: 'u', password: 'p' }; const real = globalThis.fetch;
const read = (p) => readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8');
afterEach(() => { globalThis.fetch = real; });
/** Answers in order: an object is a JSON body, an Error is thrown. */
const fake = (...answers) => { const sent = []; globalThis.fetch = async (url, o) => { sent.push({ url, body: JSON.parse(o.body) }); const a = answers.shift(); if (a instanceof Error) throw a; return a instanceof Response ? a : Response.json(a); }; return sent; };
const OK = { Status: 'OK', Cost: 35, MsgFollowUpUniqueCode: '8efd86fb78a56a5145ed7739dcb00c78581c5375' };

describe('EgoSMS', () => {
  it('sends the documented request, with the number as 2567XXXXXXXX however it was typed', async () => {
    for (const typed of ['0741341483', '+256741341483', '256741341483', '0741 341-483']) {
      const sent = fake(OK);
      const r = await ego.send(typed, 'Hello', { ...login, senderId: 'DRAIS' });
      assert.deepEqual([sent[0].url, sent[0].body], [EGOSMS_URLS.live, { method: 'SendSms', userdata: login, msgdata: [{ number: '256741341483', message: 'Hello', senderid: 'DRAIS' }] }]);
      assert.deepEqual([r.success, r.messageId, r.cost], [true, OK.MsgFollowUpUniqueCode, '35 credits']);
    }
    const none = fake(); assert.equal((await ego.send('0123', 'x', login)).success, false); assert.equal(none.length, 0);
  });
  it('sandbox mode uses the sandbox', async () => { const sent = fake(OK); await ego.send('0741341483', 'x', { ...login, environment: 'sandbox' }); assert.equal(sent[0].url, EGOSMS_URLS.sandbox); });
  it('a refusal with HTTP 200 is a refusal, and a wrong login is recognised', async () => {
    fake({ Status: 'Failed', Message: 'Wrong Username or Password.' });
    const r = await ego.send('0741341483', 'x', login);
    assert.deepEqual([r.success, r.refused, r.authRejected, r.maybeSent], [false, true, true, undefined]);
  });
  it('unclear answers are marked as maybe sent; a server that was never reached is not', async () => {
    const timeout = Object.assign(new Error('t'), { name: 'TimeoutError' }); const dropped = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
    for (const a of [timeout, dropped, new Response('<html>', { status: 502 }), {}]) { const sent = fake(a); const r = await ego.send('0741341483', 'x', login); assert.deepEqual([r.maybeSent, !!r.refused, sent.length], [true, false, 1]); }
    fake(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }));
    const r = await ego.send('0741341483', 'x', login); assert.deepEqual([r.refused, !!r.maybeSent], [true, false]);
  });
  it("a refused sender ID falls back to the saved one, then to EgoSMS's own", async () => {
    const no = { Status: 'Failed', Message: 'Invalid sender id' }; const sent = fake(no, no, OK);
    assert.equal((await ego.send('0741341483', 'x', { ...login, senderId: 'SCHOOL', accountSenderId: 'DRAIS' })).success, true);
    assert.deepEqual(sent.map((s) => s.body.msgdata[0].senderid), ['SCHOOL', 'DRAIS', undefined]);
  });
  it('many numbers go in one request', async () => { const sent = fake(OK); await ego.sendMany(['0741341483', '0772000001'], 'x', login); assert.equal(sent.length, 1); assert.equal(sent[0].body.msgdata.length, 2); });
  it('balance: fractions are fine, walletType is left out, no currency is claimed', async () => {
    const sent = fake({ Status: 'OK', Balance: 96050530.5 });
    assert.deepEqual(await ego.getBalance(login), { supported: true, ok: true, amount: 96050530.5, currency: null, units: null }); assert.deepEqual(sent[0].body, { method: 'Balance', userdata: login });
    fake({ Status: 'OK' }); assert.equal((await ego.getBalance(login)).ok, false);
  });
  it('reads delivery reports', () => {
    const b = { MsgFollowUpUniqueCode: '0800fc577294c34e0b28ad2839435945', number: '256759001234', Status: 'Success', deliveryDate: '2026-08-05T08:58:23.679Z' };
    assert.equal(readEgoSmsReport(b).state, 'delivered');
    assert.equal(readEgoSmsReport({ ...b, Status: 'Failed' }).state, 'failed'); assert.equal(readEgoSmsReport({ ...b, Status: 'Undelivered' }).state, 'failed'); assert.equal(readEgoSmsReport({ ...b, Status: 'Queued' }).state, 'unknown');
    for (const bad of [null, {}, [], { MsgFollowUpUniqueCode: 5 }, { MsgFollowUpUniqueCode: "x' OR 1=1" }]) assert.equal(readEgoSmsReport(bad), null);
  });
  it('secrets stay on the server, and a message that may have gone out is not retried', () => {
    const p = read('lib/control/sms-providers.ts'); assert.doesNotMatch(p, /slice\(-4\)/); assert.match(p, /SHOWN = \['senderId', 'baseUrl', 'environment', 'rateLimitPerMinute', 'lowBalanceAt'\]/);
    assert.match(read('lib/notifications/drain.ts'), /max_attempts \|\| routed\?\.response\.maybeSent/);
    assert.match(read('lib/sms/school-routing.ts'), /!first\.response\.refused \|\| !opts\.useFallback\)\) return first/);
  });
});
