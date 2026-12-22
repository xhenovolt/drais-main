import { redirect } from 'next/navigation';

/** Roles are managed in one place. */
export default function StaffRolesPage() {
  redirect('/admin/roles');
}
