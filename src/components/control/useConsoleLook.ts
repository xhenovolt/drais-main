'use client';

/**
 * The Control Center's own look, put on the console's own element (`.ctl`). It is remembered in the
 * browser so pages open in it straight away. A school's look never comes into it.
 */
import { useEffect, useMemo, useState } from 'react';
import useSWR from 'swr';
import { ensureFontLoaded } from '@/lib/theme/apply';
import { completeLook, consoleVars, lookAttrs, type Look } from '@/lib/theme/look';

export const CONSOLE_THEME_URL = '/api/control-center/theme';
const KEY = 'drais_control_look';
const fetcher = async (u: string) => { const r = await fetch(u, { cache: 'no-store' }); if (!r.ok) throw new Error(String(r.status)); return r.json(); };

export function useConsoleLook(signedIn: boolean, resolved: 'light' | 'dark' | 'contrast') {
  const [kept, setKept] = useState<Look | null>(null);
  useEffect(() => { try { const v = localStorage.getItem(KEY); if (v) setKept(completeLook(JSON.parse(v))); } catch { /* storage blocked */ } }, []);
  const { data } = useSWR(signedIn ? CONSOLE_THEME_URL : null, fetcher, { revalidateOnFocus: false, shouldRetryOnError: false });
  const look: Look | null = data ? (data.current?.look ? completeLook(data.current.look) : null) : kept;
  useEffect(() => { if (data) try { if (data.current?.look) localStorage.setItem(KEY, JSON.stringify(data.current.look)); else localStorage.removeItem(KEY); } catch { /* storage blocked */ } }, [data]);
  useEffect(() => { ensureFontLoaded(look?.font); }, [look?.font]);
  return useMemo(() => {
    // High contrast is an operator's own reading aid: it always wins over the look's colours.
    if (!look || resolved === 'contrast') return { look, props: {} };
    const attrs = Object.fromEntries(Object.entries(lookAttrs(look)).map(([k, v]) => [`data-${k}`, v]));
    return { look, props: { ...attrs, style: consoleVars(look, resolved === 'dark') as React.CSSProperties } };
  }, [look, resolved]);
}
