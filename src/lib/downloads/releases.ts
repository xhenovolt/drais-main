/**
 * The DRAIS apps a school can download, served from DRAIS's own address (/download/windows …).
 *
 * The files are kept with the published releases. `latest.json` is written with each release by
 * scripts/build/release-manifest.mjs, so no rate-limited API is needed. Edge-safe: the middleware
 * uses this to pass the file through without the browser ever leaving DRAIS.
 */
export const DOWNLOADS = ['windows', 'windows-portable', 'linux', 'linux-appimage', 'android'] as const;
export type Download = (typeof DOWNLOADS)[number];
export interface LatestRelease { version: string; date: string; files: Partial<Record<Download, { name: string; size: number }>> }

const base = () => (process.env.DRAIS_RELEASES_URL || 'https://github.com/xhenovolt/drais-main/releases').replace(/\/+$/, '');
const KEEP_MS = 5 * 60_000;
let kept: { release: LatestRelease; until: number } | null = null;

/** "/download/windows" → "windows"; anything else → null. */
export function downloadIn(pathname: string): Download | null {
  const m = /^\/download\/([a-z-]+)\/?$/.exec(pathname);
  return m && (DOWNLOADS as readonly string[]).includes(m[1]) ? (m[1] as Download) : null;
}

/** The manifest, or null when it is not one. Names are checked because they become part of an address. */
export function readManifest(raw: unknown): LatestRelease | null {
  const m = raw as LatestRelease;
  if (!m || !/^\d+\.\d+\.\d+$/.test(m.version) || typeof m.files !== 'object' || !m.files) return null;
  const files: LatestRelease['files'] = {};
  for (const d of DOWNLOADS) {
    const f = m.files[d];
    if (f && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(f.name)) files[d] = { name: f.name, size: Number(f.size) || 0 };
  }
  return { version: m.version, date: String(m.date || ''), files };
}

export async function latestRelease(): Promise<LatestRelease | null> {
  if (kept && kept.until > Date.now()) return kept.release;
  try {
    const r = await fetch(`${base()}/latest/download/latest.json`, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
    const release = r.ok ? readManifest(await r.json()) : null;
    if (release) kept = { release, until: Date.now() + KEEP_MS };
    return release ?? kept?.release ?? null;
  } catch {
    return kept?.release ?? null; // an older answer is better than none
  }
}

/** Where the file itself is right now: a signed address that lasts a short time. */
export async function fileAddress(which: Download): Promise<URL | null> {
  const release = await latestRelease();
  const file = release?.files[which];
  if (!file) return null;
  try {
    const r = await fetch(`${base()}/download/v${release.version}/${file.name}`, { method: 'HEAD', redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(8000) });
    const to = r.headers.get('location');
    if (!to) return null;
    const url = new URL(to);
    return url.protocol === 'https:' && url.hostname.endsWith('.githubusercontent.com') ? url : null;
  } catch {
    return null;
  }
}

/** Only what a download needs. The visitor's DRAIS cookies must never reach the file store. */
export function headersForFile(from: Headers): Headers {
  const out = new Headers();
  for (const h of ['range', 'if-range', 'if-none-match', 'user-agent']) {
    const v = from.get(h);
    if (v) out.set(h, v);
  }
  return out;
}

/** What the visitor's browser needs to save, check and resume the file. */
export function headersForVisitor(from: Headers): Headers {
  const out = new Headers();
  for (const h of ['content-type', 'content-disposition', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
    const v = from.get(h);
    if (v) out.set(h, v);
  }
  return out;
}
