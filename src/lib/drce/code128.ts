/**
 * Code 128 (ISO/IEC 15417): a barcode that ordinary scanners read.
 * Letters and signs use set B, runs of digits use the shorter set C.
 */
const W = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 '
  + '212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 '
  + '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 '
  + '214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112').split(' ');
const START_B = 104, START_C = 105, TO_B = 100, TO_C = 99, STOP = 106;

export function code128Values(text: string): number[] | null {
  if (!text || /[^\x20-\x7e]/.test(text)) return null;   // such a value has no Code 128 form here; the caller shows a QR code
  const out: number[] = [];
  let set: 'B' | 'C' | null = null, i = 0;
  while (i < text.length) {
    const digits = /^\d+/.exec(text.slice(i))?.[0].length ?? 0;
    const useC = digits >= (i === 0 || i + digits === text.length ? 4 : 6) || (set === 'C' && digits >= 2);
    if (useC) {
      if (set !== 'C') {
        if (digits % 2 && set === 'B') { out.push(text.charCodeAt(i) - 32); i++; }
        out.push(set ? TO_C : START_C); set = 'C';
      }
      while (/^\d\d/.test(text.slice(i))) { out.push(Number(text.slice(i, i + 2))); i += 2; }
    } else {
      if (set !== 'B') { out.push(set ? TO_B : START_B); set = 'B'; }
      out.push(text.charCodeAt(i) - 32); i++;
    }
  }
  const check = out.reduce((n, v, k) => n + v * (k || 1), 0) % 103;
  return [...out, check, STOP];
}

/** Dark bars as [start, width] in modules, and the full width with the quiet zones scanners need. */
export function code128Bars(text: string, quiet = 10): { bars: [number, number][]; width: number } | null {
  const values = code128Values(text);
  if (!values) return null;
  const bars: [number, number][] = [];
  let x = quiet;
  for (const v of values) [...W[v]].forEach((c, k) => { const w = Number(c); if (k % 2 === 0) bars.push([x, w]); x += w; });
  return { bars, width: x + quiet };
}
