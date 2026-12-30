import { redirect } from 'next/navigation';

/** The one-off 2025 to 2026 bulk move for one school used to be here. Promotions does this for every school. */
export default function PromotePage() {
  redirect('/promotions');
}
