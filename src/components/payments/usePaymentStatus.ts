'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export interface PaymentStatusReply { status: string; reference: string; amountUgx: number; item: Record<string, unknown>; reason: string | null; receiptNo: string }
/** What the page can say when it stops waiting. `waiting`: no answer yet, but the payment is still being followed. */
export type PaymentEnd = { kind: 'successful' | 'failed' | 'review' | 'waiting'; reply: PaymentStatusReply | null };

const EVERY_MS = 4_000;
export const WAIT_SECONDS = 4 * 60;

/** Follow one payment until it ends or the wait runs out. Whatever happens here, the server keeps checking. */
export function usePaymentStatus(onEnd: (e: PaymentEnd) => void) {
  const [reference, setReference] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const end = useRef(onEnd);
  end.current = onEnd;

  useEffect(() => {
    if (!reference) return;
    let live = true;
    let timer = 0;
    const until = Date.now() + WAIT_SECONDS * 1000;
    const tock = () => setSecondsLeft(Math.max(0, Math.round((until - Date.now()) / 1000)));
    tock();
    const clock = window.setInterval(tock, 1000);
    const finish = (e: PaymentEnd) => { live = false; setReference(null); end.current(e); };
    const check = async () => {
      const r = await fetch(`/api/payments/${reference}`).then((x) => (x.ok ? x.json() : null)).catch(() => null);
      if (!live) return;
      if (r && ['successful', 'failed', 'review'].includes(r.status)) return finish({ kind: r.status, reply: r });
      if (Date.now() >= until || r?.status === 'expired') return finish({ kind: 'waiting', reply: r });
      timer = window.setTimeout(check, EVERY_MS);
    };
    timer = window.setTimeout(check, 3000);
    return () => { live = false; window.clearTimeout(timer); window.clearInterval(clock); };
  }, [reference]);

  return { reference, secondsLeft, follow: useCallback((ref: string) => setReference(ref), []) };
}
