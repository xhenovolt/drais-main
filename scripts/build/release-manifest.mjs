#!/usr/bin/env node
/** Writes latest.json: which file is for which device. DRAIS's /download page reads it. */
import fs from 'node:fs';
import path from 'node:path';

const KINDS = { 'windows-portable': /portable.*\.exe$/i, windows: /setup.*\.exe$/i, linux: /\.deb$/i, 'linux-appimage': /\.AppImage$/i, android: /\.apk$/i };

export function manifest(version, date, found) {
  const files = {}, left = [...found];
  for (const [kind, re] of Object.entries(KINDS)) {
    const i = left.findIndex((f) => re.test(f.name));
    if (i < 0) throw new Error(`no file for ${kind}`);
    files[kind] = left.splice(i, 1)[0];
  }
  return { version, date, files };
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const dir = process.argv[2];
  const { version } = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  const found = fs.readdirSync(dir).map((name) => ({ name, size: fs.statSync(path.join(dir, name)).size }));
  fs.writeFileSync(path.join(dir, 'latest.json'), JSON.stringify(manifest(version, new Date().toISOString().slice(0, 10), found), null, 2));
}
