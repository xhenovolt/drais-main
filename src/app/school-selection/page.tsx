import { redirect } from 'next/navigation';

/** Retired with /api/schools/{available,select,create}: an account belongs to the school that created it. */
export default function SchoolSelectionPage() {
  redirect('/dashboard');
}
