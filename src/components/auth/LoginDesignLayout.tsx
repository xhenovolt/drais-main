/**
 * Server side of the login design: put into the page itself, so it is there at the first paint.
 * The pages are ready-made and refreshed in the background (or at once after publishing), so
 * nobody waits for the database to see the login form, and it still opens when the database is down.
 */
import { LoginDesignProvider } from './LoginShell';
import { greetingFor, kampalaToday } from '@/lib/theme/greetings';
import { getLiveLogin } from '@/lib/theme/login-store';

export default async function LoginDesignLayout({ children }: { children: React.ReactNode }) {
  // There may be no database while the app is being built: start with the original pages.
  const building = process.env.NEXT_PHASE === 'phase-production-build';
  if (building) return <LoginDesignProvider design={null}>{children}</LoginDesignProvider>;
  const { design, greetings } = await getLiveLogin();
  return <LoginDesignProvider design={design} greetings={greetings} greeting={greetingFor(kampalaToday(), greetings)}>{children}</LoginDesignProvider>;
}
