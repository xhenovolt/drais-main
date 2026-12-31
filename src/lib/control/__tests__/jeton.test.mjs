import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import fs from 'node:fs';
import { jetonNeeds, keyFingerprint, readEnvelope, readPublicKey, sha256 } from '../jeton-rules.ts';

const pair = generateKeyPairSync('ed25519');
const pub = pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
const now = Date.parse('2027-01-01T10:00:00Z');
const req = { method: 'POST', path: '/api/control-center/schools/5?x=1', body: '{"action":"renew"}' };
const make = (over = {}, key = pair.privateKey) => {
  const part = Buffer.from(JSON.stringify({ v: 1, sub: 'abc-1', name: 'Ann', ip: '1.2.3.4', iat: now / 1000, jti: 'x'.repeat(20), m: req.method, p: req.path, h: sha256(req.body), ...over })).toString('base64url');
  return `${part}.${sign(null, Buffer.from(part), key).toString('base64url')}`;
};

test('a good signed request is accepted', () => {
  assert.deepEqual(readEnvelope(make(), pub, req, now), { sub: 'abc-1', name: 'Ann', ip: '1.2.3.4', iat: now / 1000, jti: 'x'.repeat(20) });
});

test('anything changed, old, early, or signed by someone else is refused', () => {
  assert.equal(readEnvelope(make(), pub, { ...req, body: '{"action":"archive"}' }, now), null);
  assert.equal(readEnvelope(make(), pub, { ...req, path: '/api/control-center/schools/6?x=1' }, now), null);
  assert.equal(readEnvelope(make(), pub, { ...req, method: 'DELETE' }, now), null);
  assert.equal(readEnvelope(make(), pub, req, now + 61_000), null);
  assert.equal(readEnvelope(make(), pub, req, now - 31_000), null);
  assert.equal(readEnvelope(make({}, generateKeyPairSync('ed25519').privateKey), pub, req, now), null);
  assert.equal(readEnvelope(make({ jti: 'short' }), pub, req, now), null);
  assert.equal(readEnvelope(make({ sub: "a' OR 1" }), pub, req, now), null);
  assert.equal(readEnvelope(make({ v: 2 }), pub, req, now), null);
  for (const h of ['', null, 'a.b', 'a.b.c', make() + '.x']) assert.equal(readEnvelope(h, pub, req, now), null);
  assert.equal(readEnvelope(make(), '', req, now), null);
});

test('only an Ed25519 public key can be connected', () => {
  assert.ok(readPublicKey(pub)); assert.ok(readPublicKey(pair.publicKey.export({ format: 'pem', type: 'spki' })));
  assert.match(keyFingerprint(pub), /^[0-9a-f]{4}( [0-9a-f]{4}){3}$/);
  assert.equal(readPublicKey(pair.privateKey.export({ format: 'pem', type: 'pkcs8' })), null);
  assert.equal(readPublicKey(generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ format: 'pem', type: 'spki' })), null);
  assert.equal(readPublicKey('hello'), null);
});

test('Jeton may use everyday addresses and nothing that moves money or opens secrets', () => {
  const at = (m, p, b = '{}') => jetonNeeds(m, `/api/control-center/${p}`, b);
  assert.equal(at('GET', 'schools'), 'view'); assert.equal(at('GET', 'schools/12'), 'view'); assert.equal(at('GET', 'wallet'), 'view');
  assert.equal(at('POST', 'schools/12', '{"action":"renew"}'), 'change'); assert.equal(at('POST', 'schools/12/billing'), 'change');
  assert.equal(at('POST', 'schools/12', '{"action":"hard_delete"}'), null); assert.equal(at('POST', 'schools/12', 'not json'), null);
  for (const [m, p] of [['POST', 'wallet'], ['POST', 'bills'], ['POST', 'pay'], ['GET', 'pay'], ['POST', 'users'], ['PATCH', 'users/3'], ['GET', 'migrations'], ['POST', 'migrations'],
    ['GET', 'jeton'], ['POST', 'jeton'], ['GET', 'settings'], ['POST', 'settings'], ['POST', 'sms/compose'], ['GET', 'sms/providers'], ['GET', 'backup/history'], ['GET', 'storage'],
    ['POST', 'impersonate'], ['POST', '2fa'], ['POST', 'sessions'], ['GET', 'schools/12/export'], ['POST', 'maintenance'], ['GET', 'schools/../migrations'], ['PUT', 'schools/12']]) assert.equal(at(m, p), null, `${m} ${p}`);
  assert.equal(jetonNeeds('GET', '/api/students', ''), null);
});

test('a signed request never falls back to a cookie', () => {
  const src = fs.readFileSync('src/lib/control/auth.ts', 'utf8');
  const body = src.slice(src.indexOf('export async function getControlSession'));
  assert.ok(body.indexOf('x-jeton-request') < body.indexOf('cookies.get'));
});
