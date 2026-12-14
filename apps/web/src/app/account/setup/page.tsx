import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AccountSetupView } from '@/components/auth/account-setup-form';

export const metadata: Metadata = { title: 'Keamanan Akun', robots: { index: false } };

export default function AccountSetupPage() {
  return (
    <Suspense>
      <AccountSetupView />
    </Suspense>
  );
}
