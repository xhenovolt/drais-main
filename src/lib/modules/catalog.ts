/** Every school-facing page and API, with the feature it belongs to. The list itself is generated: scripts/generate-route-catalog.mjs. */
import type { ModuleCode } from '@/lib/school-modules-codes';
import { isAlwaysOpen } from './access';
import raw from './route-catalog.json';
import { moduleForPath } from './route-map';

export interface CatalogRoute { path: string; methods?: string[]; feature: ModuleCode | null; /** can never be blocked */ open: boolean }

export const ROUTE_CATALOG: CatalogRoute[] = (raw as Array<{ path: string; methods?: string[] }>).map((r) => {
  const open = isAlwaysOpen(r.path);
  return { ...r, open, feature: open ? null : moduleForPath(r.path) };
});
