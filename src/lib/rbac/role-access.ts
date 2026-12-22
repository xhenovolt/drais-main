/**
 * What one person's roles may open: every page, and every action (method) of every API. PURE and Edge-safe: used by the
 * middleware (enforcement), the menus and the role editor. Where the facts come from: role-access-server.ts.
 *
 * An action is named "PAGE /students/list" or "DELETE /api/students/delete", with the path as the route list has it.
 */
import routes from '@/lib/modules/route-catalog.json';
import { segments } from '@/lib/modules/route-match';

export interface RoleAccess {
  /** Actions refused to this person. */
  refused: string[];
  /** Pages normally kept for certain roles that this person may open, so the menu must show them. */
  shown: string[];
}
export type Effect = 'allow' | 'block';
export type Rules = Record<string, Effect>;

const isParam = (s: string) => s.startsWith('[');
const LIST = (routes as Array<{ path: string; methods?: string[] }>)
  .map((r) => ({ ...r, segs: segments(r.path) }))
  // The same preference as Next: at the first difference, a fixed name wins over "[id]", and "[id]" over "[...rest]".
  .sort((a, b) => {
    for (let i = 0; i < Math.min(a.segs.length, b.segs.length); i++) {
      const rank = (s: string) => (s.startsWith('[...') || s.startsWith('[[') ? 2 : isParam(s) ? 1 : 0);
      if (rank(a.segs[i]) !== rank(b.segs[i])) return rank(a.segs[i]) - rank(b.segs[i]);
    }
    return b.segs.length - a.segs.length;
  });

/** The action a request performs, or null when no school route answers it. */
export function actionFor(method: string, pathname: string): string | null {
  const have = segments(pathname);
  const r = LIST.find(({ segs }) => {
    const last = segs[segs.length - 1] ?? '';
    const rest = last.startsWith('[...') || last.startsWith('[[');
    return (rest ? have.length >= segs.length - (last.startsWith('[[') ? 1 : 0) : have.length === segs.length) &&
      segs.every((s, i) => isParam(s) || s === have[i]);
  });
  if (!r) return null;
  return `${r.methods ? (method === 'HEAD' ? 'GET' : method.toUpperCase()) : 'PAGE'} ${r.path}`;
}

export interface RoleFacts { keys: string[]; codes: Set<string>; rules: Rules }
export interface ActionNeeds {
  /** Kept for these roles unless the school's super admin allows more. null = for every role. */
  only: string[] | null;
  /** A role holding any permission of this module may open it as well. */
  module?: string;
}

/** May this one role do it? (Any permission its handler asks for is checked there, on top of this.) */
export function roleMay(action: string, needs: ActionNeeds, role: RoleFacts): boolean {
  const rule = role.rules[action];
  if (rule) return rule === 'allow';
  if (!needs.only) return true;
  return needs.only.some((k) => role.keys.includes(k)) ||
    (!!needs.module && [...role.codes].some((c) => c === '*' || c.startsWith(needs.module + '.')));
}

/** "Super Admin", "super_admin" and "SuperAdmin" are one role. */
export const roleKey = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
