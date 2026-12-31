import { redirect } from 'next/navigation';

/** Branding became Settings → School Theme. Old links and bookmarks still work. */
export default function BrandingPage() {
  redirect('/settings/theme');
}
