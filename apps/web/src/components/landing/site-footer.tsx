import { Logo } from '@/components/ui/logo';
import { OUTLET } from '@/lib/outlet-info';
import { Awning } from './awning';
import { InstagramLink } from './instagram-link';

export function SiteFooter() {
  return (
    <>
      <Awning edge="bottom" />
      <footer className="bg-primary pt-10 pb-8 text-cream">
        <div className="mx-auto flex max-w-6xl flex-col gap-5 px-5 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-x-10 gap-y-3">
            <div className="flex flex-col gap-2">
              <Logo variant="light" width={132} />
              <p className="font-hand text-2xl leading-tight">Two worlds. One table. Simply, makan.</p>
            </div>
            <InstagramLink />
          </div>
          <div className="flex flex-wrap justify-between gap-x-8 gap-y-2 border-t border-cream/25 pt-4 text-sm">
            <p>
              <a href={OUTLET.whatsappUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center hover:underline">
                WhatsApp {OUTLET.whatsappDisplay}
              </a>
              {' · '}
              {OUTLET.shortAddress}
            </p>
            <p className="self-center">© 2026 Matwona Kitchen Bandung</p>
          </div>
          <p className="text-xs">Foto menu: materi Matwona.</p>
        </div>
      </footer>
    </>
  );
}
