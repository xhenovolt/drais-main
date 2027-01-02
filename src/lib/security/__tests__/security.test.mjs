import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { derivedSecrets, sameSecret } from '../server-secret.ts';
import { addressKind, checkDeviceUrl, deviceUrl } from '../device-address.ts';
import { fileKind, schoolFolder, svgIsPlain } from '../uploads.ts';
import { relayKeyFor, relayMayIn } from '../../biometric/relay-key.ts';
import { receiptToken, verifyReceiptToken } from '../../finance/receiptToken.ts';
import { encryptionUtil, openPassword, sealPassword } from '../../services/EncryptionUtil.ts';
import { ACTIONS, ACTION_KEYS, accessOf, startingRules } from '../../rbac/role-access-server.ts';

const root = new URL('../../../../', import.meta.url).pathname;
const NAMES = ['NODE_ENV', 'VERCEL', 'RELAY_KEY', 'RECEIPT_VERIFY_SECRET', 'DEVICE_ENCRYPTION_KEY', 'SMS_PROVIDER_ENCRYPTION_KEY', 'ENCRYPTION_KEY', 'DRAIS_VERIFICATION_SECRET', 'SESSION_COOKIE_SECRET'];
const was = Object.fromEntries(NAMES.map((n) => [n, process.env[n]]));
const env = (o = {}) => { for (const n of NAMES) { delete process.env[n]; if (o[n] !== undefined) process.env[n] = o[n]; } };
afterEach(() => env(was));
const A = 'a'.repeat(40), B = 'b'.repeat(64), prod = { NODE_ENV: 'production' };

describe('keys', () => {
  it('no published key is left in the code', () => {
    const files = execFileSync('git', ['ls-files', 'src', 'workers', 'electron', 'scripts'], { cwd: root, encoding: 'utf8', maxBuffer: 1e8 }).split('\n').filter((f) => f && /\.(tsx?|[cm]?js|py|go|sh|bat|example|json)$/.test(f) && !f.includes('generated') && !f.includes('__tests__'));
    for (const f of files) { let s; try { s = readFileSync(root + f, 'utf8'); } catch { continue; } assert.ok(!/DRAIS-[0-9A-F]{32}|drais-relay-default/.test(s), f); }
  });
  it('a server without any secret makes no keys in production', () => {
    env(prod); assert.deepEqual(derivedSecrets('x'), []); assert.equal(relayKeyFor('SN1'), null); assert.equal(receiptToken('R1', 1), null);
    assert.throws(() => encryptionUtil.encrypt('p'), /DEVICE_ENCRYPTION_KEY/); assert.equal(relayMayIn('', 'SN1'), false); assert.equal(relayMayIn(undefined, undefined), false);
  });
  it('each purpose has its own', () => { const e = { ...prod, SESSION_COOKIE_SECRET: A }; assert.notDeepEqual(derivedSecrets('x', e), derivedSecrets('y', e)); assert.ok(!derivedSecrets('x', e).includes(A)); });
  it('compares safely', () => { assert.ok(sameSecret('ab', 'ab')); for (const [x, y] of [['ab', 'ac'], ['a', 'ab'], ['', ''], [undefined, undefined], [1, 1]]) assert.equal(sameSecret(x, y), false); });
});
describe('relay', () => {
  it("a machine's key opens that machine only", () => {
    env({ ...prod, SESSION_COOKIE_SECRET: A }); const k = relayKeyFor('SN1');
    assert.ok(relayMayIn(k, 'SN1')); assert.equal(relayMayIn(k, 'SN2'), false); assert.equal(relayMayIn(k, undefined), false); assert.equal(relayMayIn('wrong', 'SN1'), false);
  });
  it('keys already given out survive a further secret, and the older shared key works while it is set', () => {
    env({ ...prod, SESSION_COOKIE_SECRET: A }); const k = relayKeyFor('SN1');
    env({ ...prod, SESSION_COOKIE_SECRET: A, DEVICE_ENCRYPTION_KEY: B, RELAY_KEY: 'shared-one' }); assert.ok(relayMayIn(k, 'SN1')); assert.ok(relayMayIn('shared-one', 'SN9'));
  });
});
describe('receipts', () => {
  const old = (no, id) => crypto.createHash('sha256').update(`${no}:${id}:${readFileSync(root + 'src/lib/finance/receiptToken.ts', 'utf8').match(/value: '([^']+)'/)[1]}`).digest('hex').slice(0, 16);
  it('new codes come from a secret', () => { env({ ...prod, SESSION_COOKIE_SECRET: A }); const t = receiptToken('R1', 5); assert.ok(verifyReceiptToken('R1', 5, t)); assert.equal(verifyReceiptToken('R1', 6, t), false); assert.notEqual(t, old('R1', 5)); });
  it('receipts already printed still check; the published value proves nothing for new payments', () => {
    env({ ...prod, SESSION_COOKIE_SECRET: A });
    assert.ok(verifyReceiptToken('R1', 5, old('R1', 5), '2026-11-03T10:00:00Z')); assert.equal(verifyReceiptToken('R1', 5, old('R1', 5), '2027-02-01T10:00:00Z'), false); assert.equal(verifyReceiptToken('R1', 5, old('R1', 5)), false);
  });
});
describe('machine passwords', () => {
  it('are encrypted, and older ones can still be read', () => {
    env({ ...prod, DEVICE_ENCRYPTION_KEY: B }); const s = sealPassword('pass1');
    assert.ok(!s.includes('pass1')); assert.equal(openPassword(s), 'pass1'); assert.equal(openPassword('plain-old'), 'plain-old'); assert.equal(openPassword(null), ''); assert.equal(sealPassword(''), '');
    const iv = crypto.randomBytes(16), c = crypto.createCipheriv('aes-256-gcm', Buffer.alloc(32), iv), body = c.update('zero', 'utf8', 'hex') + c.final('hex');
    assert.equal(encryptionUtil.decrypt(iv.toString('hex') + c.getAuthTag().toString('hex') + body), 'zero');
    assert.throws(() => encryptionUtil.decrypt(s.slice(5, -2) + '00'));
  });
  it('fit the column', () => { env({ ...prod, DEVICE_ENCRYPTION_KEY: B }); assert.ok(sealPassword('x'.repeat(80)).length <= 255); });
});
describe('machine addresses', () => {
  it('knows its own, private and public', () => {
    for (const ip of ['127.0.0.1', '169.254.169.254', '0.0.0.0', '::1', '::', '::ffff:127.0.0.1', 'fe80::1', '224.0.0.1', '::ffff:7f00:1']) assert.equal(addressKind(ip), 'own', ip);
    for (const ip of ['10.0.0.5', '192.168.1.197', '172.16.0.1', '100.64.0.1', 'fd00::1', '::ffff:192.168.1.2']) assert.equal(addressKind(ip), 'private', ip);
    for (const ip of ['41.210.1.1', '172.32.0.1', '2001:db8::1']) assert.equal(addressKind(ip), 'public', ip);
  });
  it('takes only an address, a port and a path', () => {
    assert.equal(deviceUrl({ ip_address: '192.168.1.197', port: '80', api_url: '/cgi?a=b' }).href, 'http://192.168.1.197/cgi?a=b');
    for (const d of [{ ip_address: 'a@b' }, { ip_address: '1.2.3.4/x' }, { ip_address: '1.2.3.4', port: 0 }, { ip_address: '1.2.3.4', protocol: 'file' }, { ip_address: '1.2.3.4', api_url: '@evil.com/' }, { ip_address: '1.2.3.4', api_url: '//evil.com' }, { ip_address: '' }]) assert.throws(() => deviceUrl(d), undefined, JSON.stringify(d));
  });
  it('refuses the server itself in every spelling; private ones only online', async () => {
    env(prod); for (const ip of ['127.0.0.1', '2130706433', '0x7f.1', '127.1', 'localhost', '169.254.169.254']) await assert.rejects(async () => checkDeviceUrl(deviceUrl({ ip_address: ip }, '/')), undefined, ip);
    await checkDeviceUrl(deviceUrl({ ip_address: '192.168.1.197' }, '/')); env({ ...prod, VERCEL: '1' }); await assert.rejects(checkDeviceUrl(deviceUrl({ ip_address: '192.168.1.197' }, '/')), /school's own network/);
  });
});
describe('uploads', () => {
  const b = (s) => Buffer.from(s, 'latin1');
  it('goes by content', () => {
    assert.equal(fileKind(b('\xff\xd8\xff\xe0')), 'jpg'); assert.equal(fileKind(b('\x89PNG\r\n\x1a\n')), 'png'); assert.equal(fileKind(b('RIFF0000WEBP')), 'webp'); assert.equal(fileKind(b('%PDF-1.7')), 'pdf');
    assert.equal(fileKind(b('<?xml version="1.0"?>\n<!-- x -->\n<svg xmlns="x"/>')), 'svg'); for (const s of ['<html><svg>', 'MZ', '', '<script>']) assert.equal(fileKind(b(s)), null, s);
  });
  it('plain SVG logos pass, active ones do not', () => {
    for (const s of ['<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><style>.a{fill:red}</style><use xlink:href="#a"/><path d="M0 0"/></svg>', '<svg><image href="data:image/png;base64,AA"/></svg>']) assert.ok(svgIsPlain(b(s)), s);
    for (const s of ['<svg><script>1</script></svg>', '<svg onload="x()">', '<svg><a href="javascript:x"/>', '<svg><a href="java&#x73;cript:x"/>', '<svg><image href="https://e.com/a.png"/>', '<!DOCTYPE svg [<!ENTITY a "b">]><svg/>', '<svg><foreignObject/>', '<svg><set attributeName="href"/>', '<svg><image href="data:image/svg+xml,x"/>']) assert.equal(svgIsPlain(b(s)), false, s);
  });
  it("always lands in the school's own folder", () => { assert.equal(schoolFolder(7, 'drais/logos'), 'drais/school-7/logos'); assert.equal(schoolFolder(7, '../../school-8'), 'drais/school-7'); assert.equal(schoolFolder(7, null), 'drais/school-7'); assert.equal(schoolFolder(7, 'drais/school-8/x/..'), 'drais/school-7'); });
});
describe('a new role', () => {
  const rules = startingRules(), role = { keys: ['librarian'], codes: new Set(), rules }, no = new Set(accessOf([role]).refused);
  it('starts without money, marks, group changes and deleting', () => {
    for (const k of ['POST /api/promotions/bulk', 'POST /api/promotions/promote', 'POST /api/reminders/send-teacher-reminder', 'POST /api/sms/send', 'DELETE /api/students/delete', 'POST /api/students/bulk/delete', 'POST /api/class_results/bulk-submit', 'POST /api/students/fee_items', 'POST /api/students/duplicates/merge', 'PATCH /api/terms/[id]', 'POST /api/students/import', 'POST /api/snapshots/generate']) { assert.ok(ACTION_KEYS.has(k), k); assert.ok(no.has(k), k); }
  });
  it('can still look, and do everyday work', () => {
    assert.ok(Object.keys(rules).every((k) => !/^(PAGE|GET) /.test(k)));
    for (const k of ['PAGE /students/list', 'POST /api/notifications/mark-read', 'POST /api/attendance/mark', 'PUT /api/students/edit', 'POST /api/work-plans']) { assert.ok(ACTION_KEYS.has(k), k); assert.ok(!no.has(k), k); }
  });
  it('only what nothing else guards is blocked', () => { for (const a of ACTIONS) if (rules[a.key]) assert.ok(a.codes === null && !a.only, a.key); });
});
