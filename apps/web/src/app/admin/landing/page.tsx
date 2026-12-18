'use client';

import { AdminShell } from '@/components/admin/admin-shell';
import { LandingAdmin } from '@/components/admin/landing-admin';

export default function AdminLandingPage() {
  return (
    <AdminShell title="Kelola Landing Page">
      {() => <LandingAdmin />}
    </AdminShell>
  );
}
