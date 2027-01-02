/** What an uploaded file really is, read from its first bytes. The name and type the browser sends can be anything. */
export type FileKind = 'jpg' | 'png' | 'gif' | 'webp' | 'svg' | 'pdf';

export function fileKind(data: Buffer): FileKind | null {
  const at = (s: string, i = 0) => data.subarray(i, i + s.length).toString('latin1') === s;
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'jpg';
  if (at('\x89PNG\r\n\x1a\n')) return 'png';
  if (at('GIF87a') || at('GIF89a')) return 'gif';
  if (at('RIFF') && at('WEBP', 8)) return 'webp';
  if (data.subarray(0, 1024).includes('%PDF-')) return 'pdf';
  if (/^\uFEFF?\s*(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>[]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(data.subarray(0, 4096).toString('utf8'))) return 'svg';
  return null;
}

/** An SVG is a small program as well as a picture. Ordinary logos pass; anything that can run or call out does not. */
export function svgIsPlain(data: Buffer): boolean {
  const s = data.toString('utf8');
  return !/<\s*(script|foreignObject|iframe|object|embed|handler|set|animate\w*)\b/i.test(s) && !/[\s"'/]on[a-z]+\s*=/i.test(s) && !/<!ENTITY/i.test(s)
    && !/(javascript|vbscript)\s*:/i.test(s.replace(/&#?\w+;|\s/g, '')) && !/(href|src)\s*=\s*["']?\s*(?!#|["']|data:image\/(png|jpe?g|gif|webp))[^\s>]/i.test(s) && !/@import/i.test(s);
}

/** The school's own folder, whatever the browser asked for. Only the last word of the wish is kept. */
export function schoolFolder(schoolId: number, wish: unknown): string {
  const last = String(wish ?? '').split('/').filter(Boolean).pop()?.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40);
  return `drais/school-${schoolId}${last && !/^school-/.test(last) ? `/${last}` : ''}`;
}
