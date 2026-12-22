/** PURE and Edge-safe: path matching shared by the feature map, the middleware, the menus and the Control Center. */

/** "/api/Fees/12/?x=1" → ["api","Fees","12"], percent-encoding undone so "/%66inance" cannot slip past a block. */
export function segments(pathname: string): string[] {
  return (pathname || '').split(/[?#]/)[0].split('/').filter(Boolean).map((s) => {
    try { return decodeURIComponent(s); } catch { return s; }
  });
}

/** True when `pathname` is `route` or anything below it. "[id]" stands for any one segment. */
export function routeMatches(route: string, pathname: string): boolean {
  const want = segments(route), have = segments(pathname);
  return want.length > 0 && have.length >= want.length &&
    want.every((w, i) => w === have[i] || (w.startsWith('[') && w.endsWith(']')));
}
