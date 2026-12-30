import type { NextRequest } from 'next/server';

/** Where MarzPay reports back. Null without a public https address: then status checks alone settle the payment. */
export function paymentCallbackUrl(req: NextRequest): string | null {
  const configured = process.env.APP_PUBLIC_URL?.trim().replace(/\/+$/, '');
  const base = configured || (req.nextUrl.protocol === 'https:' ? req.nextUrl.origin : '');
  return base ? `${base}/api/webhooks/marzpay` : null;
}
