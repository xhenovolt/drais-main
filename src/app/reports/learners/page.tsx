import { redirect } from 'next/navigation';

/** The old learner report had no data behind it. Reports lists the ones that do. */
export default function LearnersReport() {
  redirect('/reports');
}
