import test from 'node:test';
import assert from 'node:assert/strict';
import { downloadIn, headersForFile, readManifest } from '../releases.ts';
import { manifest } from '../../../../scripts/build/release-manifest.mjs';

test('only the known downloads are passed through', () => {
  assert.equal(downloadIn('/download/windows'), 'windows');
  assert.equal(downloadIn('/download/linux-appimage/'), 'linux-appimage');
  for (const p of ['/download', '/download/', '/download/other', '/download/windows/x', '/download/../login']) assert.equal(downloadIn(p), null, p);
});

test('the installer and the portable app are told apart, and a missing file stops the release', () => {
  const f = (name) => ({ name, size: 1 });
  const all = [f('DRAIS-2.0.0-portable.exe'), f('DRAIS-2.0.0-x64-win.exe'), f('DRAIS-2.0.0-amd64.deb'), f('DRAIS-2.0.0-x86_64.AppImage'), f('DRAIS-2.0.0.apk')];
  const m = manifest('2.0.0', '2026-12-30', all);
  assert.equal(m.files.windows.name, 'DRAIS-2.0.0-x64-win.exe');
  assert.equal(m.files['windows-portable'].name, 'DRAIS-2.0.0-portable.exe');
  assert.deepEqual(readManifest(m), m);
  assert.throws(() => manifest('2.0.0', '', all.slice(0, 4)), /android/);
});

test('a manifest cannot point outside the release', () => {
  assert.equal(readManifest({ version: '2.0.0/../../x', files: {} }), null);
  assert.equal(readManifest(null), null);
  assert.deepEqual(readManifest({ version: '2.0.0', files: { windows: { name: '../../evil.exe', size: 1 } } }).files, {});
});

test('sign-in cookies are never sent to the file store', () => {
  const h = headersForFile(new Headers({ cookie: 'drais_session=x', authorization: 'Bearer x', range: 'bytes=5-', 'user-agent': 'UA' }));
  assert.deepEqual([...h.keys()].sort(), ['range', 'user-agent']);
});
