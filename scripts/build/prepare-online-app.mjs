#!/usr/bin/env node
/**
 * Finds the address the Android app opens and writes it into mobile/online/online.js.
 *
 * The app opens the online DRAIS instead of carrying its own server: a server inside the
 * APK needs the database password inside the APK, and anyone can unpack a public download.
 *
 * The first address whose sign-in page answers is used: DRAIS_APP_URL (a repository
 * variable), then the known ones. None answering stops the build: an app that opens
 * nothing must not be released.
 */
import fs from 'node:fs';

const candidates = [process.env.DRAIS_APP_URL, 'https://sims.drais.pro', 'https://drais-main.vercel.app']
  .filter(Boolean).map((u) => u.trim().replace(/\/+$/, ''));

for (const url of candidates) {
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(url)) { console.warn(`skipped ${url}: not a plain https address`); continue; }
  try {
    const r = await fetch(`${url}/login`, { signal: AbortSignal.timeout(20000) });
    const ok = r.ok && /DRAIS/i.test(await r.text());
    console.log(`${url}/login → ${r.status}${ok ? '' : ' (not a DRAIS sign-in page)'}`);
    // The final address after redirects, so the app never leaves its allowed host.
    if (!ok) continue;
    const origin = new URL(r.url).origin;
    fs.writeFileSync('mobile/online/online.js', `window.DRAIS_URL = ${JSON.stringify(origin)};\n`);
    if (process.env.GITHUB_ENV) fs.appendFileSync(process.env.GITHUB_ENV, `DRAIS_APP_URL=${origin}\n`);
    console.log(`The app will open ${origin}`);
    process.exit(0);
  } catch (e) { console.warn(`${url} did not answer: ${e.cause?.code || e.message}`); }
}
console.error('No DRAIS address answered. Set the repository variable DRAIS_APP_URL to the online address.');
process.exit(1);
