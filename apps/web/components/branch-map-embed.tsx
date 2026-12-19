import { ExternalLink, MapPin } from 'lucide-react';

export type BranchMapPoint = {
  title: string;
  brandLabel?: string;
  address: string;
  lat: number;
  lng: number;
  zoom?: number;
  firmUrl: string;
  openLabel?: string;
};

/** Interactive map pin from verified 2GIS coordinates (Yandex widget embeds reliably). */
export function branchMapEmbedSrc(lat: number, lng: number, zoom = 18): string {
  return `https://yandex.ru/map-widget/v1/?ll=${lng}%2C${lat}&z=${zoom}&pt=${lng}%2C${lat}%2Cpm2rdm&l=map`;
}

export function BranchMapEmbed({
  title,
  brandLabel,
  address,
  lat,
  lng,
  zoom = 18,
  firmUrl,
  openLabel = 'Открыть в 2GIS',
  heightClassName = 'h-[340px] sm:h-[460px]',
}: BranchMapPoint & { heightClassName?: string }) {
  return (
    <div className="overflow-hidden rounded-3xl border border-ink-200 bg-card shadow-sm">
      <div className="flex items-start justify-between gap-3 border-b border-ink-100 px-4 py-3">
        <div className="min-w-0">
          {brandLabel ? (
            <p className="text-[0.68rem] font-bold uppercase tracking-[0.12em] text-brand-600">
              {brandLabel}
            </p>
          ) : null}
          <p className="text-sm font-bold text-ink-900">{title}</p>
          <p className="mt-0.5 flex items-start gap-1.5 text-xs text-ink-500">
            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-600" aria-hidden />
            <span>{address}</span>
          </p>
        </div>
        <a
          href={firmUrl}
          target="_blank"
          rel="noreferrer noopener"
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-brand-600 px-3 py-1.5 text-[0.7rem] font-bold text-white hover:bg-brand-700"
        >
          2GIS
          <ExternalLink className="h-3 w-3" aria-hidden />
        </a>
      </div>
      <div className={`relative w-full ${heightClassName}`}>
        <iframe
          title={`Карта: ${brandLabel ? `${brandLabel} — ` : ''}${title}`}
          src={branchMapEmbedSrc(lat, lng, zoom)}
          className="absolute inset-0 h-full w-full border-0"
          loading="lazy"
          referrerPolicy="no-referrer-when-downgrade"
          allowFullScreen
        />
      </div>
      <div className="border-t border-ink-100 px-4 py-3">
        <a
          href={firmUrl}
          target="_blank"
          rel="noreferrer noopener"
          className="inline-flex items-center gap-1.5 text-xs font-bold text-brand-700 hover:text-brand-900"
        >
          {openLabel}
          <ExternalLink className="h-3.5 w-3.5" aria-hidden />
        </a>
      </div>
    </div>
  );
}
