'use client';

/**
 * The published login design around a login, sign-up or forgotten-password form. It draws the
 * background, logo, words and footer, and gives the form its colours. The form is passed in
 * untouched: what it checks and sends is not this file's business.
 */
import React, { createContext, useContext, useEffect, useState } from 'react';
import { BrandBadge } from '@/components/brand/Logo';
import { DEFAULT_GREETINGS, greetingFor, kampalaToday, type Decor, type Greeting, type GreetingSettings } from '@/lib/theme/greetings';
import { designBackdrop, designCss, imageUrl, type LoginDesign } from '@/lib/theme/login-design';

interface Dress { design: LoginDesign | null; greetings?: GreetingSettings; greeting?: Greeting | null; date?: string }
const Ctx = createContext<Dress>({ design: null });
export const useLoginDesign = () => useContext(Ctx).design;
export const LoginDesignProvider = ({ children, ...dress }: Dress & { children: React.ReactNode }) => <Ctx.Provider value={dress}>{children}</Ctx.Provider>;

/** Today's greeting. The page may have been made ready earlier, so the browser checks the date again. */
export function useLoginGreeting(): Greeting | null {
  const { greetings = DEFAULT_GREETINGS, greeting = null, date } = useContext(Ctx);
  const [now, setNow] = useState<Greeting | null>(greeting);
  useEffect(() => { setNow(greetingFor(date ?? kampalaToday(), greetings)); }, [date, greetings]);
  return now;
}

const DECOR: Record<Exclude<Decor, null>, string[]> = {
  party: ['#f59e0b', '#2563eb', '#db2777', '#16a34a', '#7c3aed'], snow: ['#93c5fd', '#dc2626', '#16a34a', '#bfdbfe'], flag: ['#111827', '#facc15', '#dc2626'], lights: ['#f59e0b', '#facc15', '#0f766e'],
};
/** A few small pieces drifting down behind the form. Decoration only; hidden when the device asks for less motion. */
export function LoginDecor({ kind }: { kind: Decor }) {
  if (!kind) return null;
  const colours = DECOR[kind];
  return (
    <div aria-hidden className="login-decor" data-decor={kind}>
      {Array.from({ length: 18 }, (_, i) => <i key={i} style={{ insetInlineStart: `${(i * 37 + 5) % 100}%`, background: colours[i % colours.length], animationDelay: `${-((i * 53) % 14)}s`, animationDuration: `${11 + (i % 5) * 2}s` }} />)}
    </div>
  );
}

export default function LoginShell({ design: d, page, note, children }: { design: LoginDesign; page: 'login' | 'signup' | 'other'; note?: React.ReactNode; children: React.ReactNode }) {
  const hello = useLoginGreeting();
  const back = designBackdrop(d);
  const words = page === 'other' ? null : page === 'signup' ? { title: d.signupHeadline, sub: d.signupSubtext } : hello ? { title: hello.title, sub: hello.text } : { title: d.headline, sub: d.subtext };
  const split = d.layout === 'split';
  const behind = !split && d.layout !== 'minimal' ? back : null;
  const plain = 'text-gray-900 dark:text-white';

  const logo = d.logo === 'none' ? null : d.logo === 'own' && d.logoImage
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={imageUrl(d.logoImage)} alt="" className="max-h-16 max-w-[14rem] object-contain" />
    : <BrandBadge size={56} className="!rounded-xl shadow-lg" />;
  const intro = (align: string) => (logo || words?.title || words?.sub) ? (
    <div className={`flex flex-col gap-3 ${align}`}>
      {logo}
      {words?.title && <h1 className={`text-balance font-bold ${split ? 'text-2xl lg:text-4xl' : 'text-3xl'}`}>{words.title}</h1>}
      {words?.sub && <p className={`text-pretty opacity-90 ${split ? 'text-sm lg:text-lg' : 'text-sm'}`}>{words.sub}</p>}
    </div>
  ) : null;
  const foot = (d.footer || d.links.length > 0) && (
    <footer className="mt-6 text-center text-xs opacity-90">
      {d.footer && <p>{d.footer}</p>}
      {d.links.length > 0 && <p className="mt-2 flex flex-wrap justify-center gap-x-4 gap-y-1">{d.links.map((l, i) => <a key={i} href={l.url} {...(l.url.startsWith('https:') ? { target: '_blank', rel: 'noopener noreferrer' } : {})} className="py-1 underline underline-offset-2">{l.label}</a>)}</p>}
    </footer>
  );
  const decor = page === 'login' && <LoginDecor kind={hello?.decor ?? null} />;
  const form = <div data-login-form>{children}</div>;

  return (
    <div data-login={d.layout} data-login-btn={d.button} data-login-titled={words?.title ? 'yes' : 'no'} className={`min-h-dvh bg-gray-50 dark:bg-gray-900 ${plain}`}>
      <style>{designCss(d)}</style>
      {split ? (
        <div className={`flex min-h-dvh flex-col ${d.side === 'end' ? 'lg:flex-row-reverse' : 'lg:flex-row'}`}>
          <div className={`flex flex-col justify-center px-6 py-8 lg:w-1/2 lg:p-14 ${back ? '' : 'bg-gray-100 dark:bg-gray-800'}`} style={back ? { background: back.background, color: back.text } : undefined}>
            <div className="mx-auto w-full max-w-md lg:max-w-lg">{intro('items-start text-start')}</div>
          </div>
          <div className="relative flex flex-1 items-center justify-center px-4 py-8 lg:p-10">{decor}<div className="relative w-full max-w-md">{form}{note}{foot}</div></div>
        </div>
      ) : (
        <div className="relative flex min-h-dvh items-center justify-center px-4 py-10" style={behind ? { background: behind.background, color: behind.text } : undefined}>
          {decor}
          <div className="relative w-full max-w-md">
            <div className="mb-7">{intro('items-center text-center')}</div>
            {form}{note}{foot}
          </div>
        </div>
      )}
    </div>
  );
}
