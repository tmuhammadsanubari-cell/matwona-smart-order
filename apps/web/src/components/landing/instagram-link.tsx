import { OUTLET } from '@/lib/outlet-info';
import { InstagramIcon } from './icons';

export function InstagramLink() {
  return (
    <a
      href={OUTLET.instagramUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-h-11 w-fit items-center gap-2 text-sm font-extrabold hover:underline"
    >
      <InstagramIcon />
      <span className="sr-only">Instagram </span>
      {OUTLET.instagramHandle}
    </a>
  );
}
