'use client';

import { AdminShell } from '@/components/admin/admin-shell';
import { CashierDashboard } from '@/components/cashier/cashier-dashboard';

/** Admin memantau kasir tanpa kehilangan navigasi owner. */
export default function AdminCashierPage() {
  return (
    <AdminShell title="Dashboard Kasir">
      {() => <CashierDashboard embedded />}
    </AdminShell>
  );
}
