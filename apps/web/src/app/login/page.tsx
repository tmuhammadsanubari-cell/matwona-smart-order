import type { Metadata } from 'next';
import { Suspense } from 'react';
import { LoginForm } from '@/components/auth/login-form';
import { Logo } from '@/components/ui';

export const metadata: Metadata = { title: 'Masuk staf', robots: { index: false } };

// Login staf (FR-009, desain K1): panel brand hijau di kiri (layar lebar), form di kanan.
// Pelanggan tidak login (CLAUDE.md aturan 9).
export default function LoginPage() {
  return (
    <div className="flex min-h-dvh flex-col lg:flex-row">
      <aside className="flex flex-col justify-between gap-6 bg-primary px-6 py-6 lg:w-1/2 lg:p-16">
        <Logo width={160} priority className="lg:w-55" />
        <div className="hidden lg:block">
          <div className="flex min-h-75 flex-col justify-between gap-8 rounded-[24px] bg-cream p-8 text-primary xl:min-h-85 xl:p-10">
            <p className="text-5xl leading-[1.06] font-extrabold tracking-tight xl:text-6xl">
              Two worlds.
              <br />
              One table.
            </p>
            <p className="self-end font-serif text-3xl italic xl:text-4xl">Simply, makan.</p>
          </div>
        </div>
      </aside>
      <main className="flex flex-1 items-center justify-center px-4 py-8 lg:w-1/2">
        <div className="w-full max-w-[420px]">
          {/* useSearchParams (?next=) butuh Suspense boundary saat prerender. */}
          <Suspense>
            <LoginForm />
          </Suspense>
        </div>
      </main>
    </div>
  );
}
