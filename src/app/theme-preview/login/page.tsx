'use client';

/**
 * The real login and sign-up pages wearing a DRAFT design, for Control Center → Login Pages.
 * Nothing can be typed or sent here (`inert`), and only the page that framed it can change it.
 */
import React, { useEffect, useState } from 'react';
import LoginPage from '@/app/login/page';
import SignupPage from '@/app/signup/page';
import { LoginDesignProvider } from '@/components/auth/LoginShell';
import { cleanGreetings, type GreetingSettings } from '@/lib/theme/greetings';
import { cleanDesign, type LoginDesign } from '@/lib/theme/login-design';

export default function LoginDesignPreview() {
  const [s, setS] = useState<{ design: LoginDesign | null; page: string; greetings: GreetingSettings; date: string } | null>(null);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== window.parent || e.data?.type !== 'drais-login-preview') return;
      document.documentElement.classList.toggle('dark', e.data.dark === true);
      setS({ design: e.data.design ? cleanDesign(e.data.design) : null, page: String(e.data.page), greetings: cleanGreetings(e.data.greetings), date: String(e.data.date) });
    };
    window.addEventListener('message', on);
    window.parent?.postMessage({ type: 'drais-login-preview-ready' }, window.location.origin);
    return () => window.removeEventListener('message', on);
  }, []);
  if (!s) return null;
  return <LoginDesignProvider design={s.design} greetings={s.greetings} date={s.date}><div inert>{s.page === 'signup' ? <SignupPage /> : <LoginPage />}</div></LoginDesignProvider>;
}
