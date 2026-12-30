#!/usr/bin/env node
/**
 * Stops a release when a packaged app contains something that must stay private:
 * database passwords, private settings files, database dumps or learners' files.
 * Releases are public downloads and installers can be unpacked by anyone.
 *
 *   node scripts/build/check-release.mjs dist mobile/online
 *
 * Prints file names only, never what was found in them.
 */
import fs from 'node:fs';
import path from 'node:path';

const FORBIDDEN = [
  [/(^|\/)(\.env(?![^/]*\.example$)(\.[^/]*)?|env\.production|drais\.env)$/i, 'private settings file'],
  [/(^|\/)standalone\/backup\//i, 'backup folder'],
  [/\.drs$/i, 'school data export'],
  [/(^|\/)public\/(admissions|uploads\/(students|letters))\/./i, "learners' files"],
  [/(^|\/)Promotion_Manifest_[^/]*\.json$/i, 'learner list'],
  [/\.(pem|jks|keystore|p12)$/i, 'key file'],
];
const TEXT = /\.(m?[jt]sx?|cjs|json|txt|md|sql|sh|ya?ml|html|env)$/i;

export function problemIn(file, text) {
  for (const [re, what] of FORBIDDEN) if (re.test(file)) return what;
  if (!text) return null;
  if (/TIDB_PASSWORD\s*=\s*['"]?[A-Za-z0-9]{8,}/.test(text)) return 'database password';
  if (/tidbcloud\.com/.test(text)) {
    for (const m of text.matchAll(/password['"]?\s*[:=]\s*(?:process\.env\.\w+\s*(?:\|\||\?\?)\s*)?['"]([^'"\s]{8,})['"]/gi)) {
      if (/\d/.test(m[1]) && /[A-Za-z]/.test(m[1])) return 'database password';
    }
  }
  return null;
}

function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p); else if (e.isFile()) yield p;
  }
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  let checked = 0; const found = [];
  for (const root of process.argv.slice(2)) {
    for (const p of walk(root)) {
      const rel = p.split(path.sep).join('/');
      if (/\/node_modules\//.test(rel)) continue;
      checked++;
      const what = problemIn(rel, TEXT.test(rel) && fs.statSync(p).size < 50e6 ? fs.readFileSync(p, 'utf8') : '');
      if (what) found.push(`${what}: ${rel}`);
    }
  }
  if (!checked) { console.error('Nothing to check: no packaged files were found.'); process.exit(1); }
  if (found.length) { console.error(`These must not be published:\n  ${found.join('\n  ')}`); process.exit(1); }
  console.log(`${checked} packaged files checked, nothing private in them.`);
}
