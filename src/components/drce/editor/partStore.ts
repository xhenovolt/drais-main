/** The small part picked inside the selected section: one heading, label or cell. */
import { useSyncExternalStore } from 'react';
import type { DRCEFrame, DRCEMutation, DRCEPart, DRCESection } from '@/lib/drce/schema';

/** `piece`: the thing that moves when it is dragged — for a word, the field or block it belongs to. */
export interface PickedPart { sectionId: string; key: string; text: string; piece?: string }
let picked: PickedPart | null = null;
const listeners = new Set<() => void>();
export const parts = {
  get: () => picked,
  pick(p: PickedPart | null) { if (p?.sectionId === picked?.sectionId && p?.key === picked?.key && p?.piece === picked?.piece) return; picked = p; listeners.forEach(f => f()); },
};
export const usePickedPart = () => useSyncExternalStore(f => { listeners.add(f); return () => { listeners.delete(f); }; }, parts.get, () => null);

/** Change one part and leave every other alone. `null` puts it back as it was. */
export function partMutation(section: DRCESection, key: string, patch: Partial<DRCEPart> | null): DRCEMutation {
  const all = { ...(section.frame?.parts ?? {}) };
  const next = patch ? Object.fromEntries(Object.entries({ ...(all[key] ?? {}), ...patch }).filter(([, v]) => v !== undefined)) as DRCEPart : {};
  if (Object.keys(next).length) all[key] = next; else delete all[key];
  return { type: 'SET_FRAME', sectionId: section.id, frame: { parts: Object.keys(all).length ? all : undefined } as Partial<DRCEFrame> };
}
