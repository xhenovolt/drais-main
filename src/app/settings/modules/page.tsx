import { redirect } from 'next/navigation';

/** Features are set by the subscription, in the Control Center. The read-only list lives on one page. */
export default function SettingsModulesPage() {
  redirect('/admin/modules');
}
