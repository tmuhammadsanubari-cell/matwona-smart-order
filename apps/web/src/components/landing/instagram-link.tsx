'use client';

import { useOutletView } from './outlet-data';
import { InstagramIcon } from './icons';

export function InstagramLink() {
  const outlet = useOutletView();
  const hasInstagram = Boolean(outlet.instagramHandle && outlet.instagramUrl);
  const hasTiktok = Boolean(outlet.tiktokHandle && outlet.tiktokUrl);

  if (!hasInstagram && !hasTiktok) return null;

  return (
    <div className="flex flex-wrap items-center gap-4">
      {hasInstagram && (
        <a
          href={outlet.instagramUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 w-fit items-center gap-2 text-sm font-extrabold hover:underline"
        >
          <InstagramIcon />
          <span className="sr-only">Instagram </span>
          {outlet.instagramHandle}
        </a>
      )}
      {hasTiktok && (
        <a
          href={outlet.tiktokUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 w-fit items-center gap-1.5 text-sm font-extrabold hover:underline"
        >
          <span>TikTok {outlet.tiktokHandle}</span>
        </a>
      )}
    </div>
  );
}
