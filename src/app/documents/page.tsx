import { redirect } from 'next/navigation';

/** Learners' documents are kept here. The old page sent files to a server that no longer exists. */
export default function DocumentsPage() {
  redirect('/students/documents');
}
