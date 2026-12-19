import type { ReactNode } from 'react';

interface PageHeroProps {
  eyebrow: string;
  title: string;
  subtitle?: string;
  children?: ReactNode;
}

export function PageHero({ eyebrow, title, subtitle, children }: PageHeroProps) {
  return (
    <section className="panel-soft relative overflow-hidden border-b border-ink-100">
      <div className="grid-fade pointer-events-none absolute inset-0" aria-hidden />
      <div className="container-page relative py-10 sm:py-16 lg:py-20">
        <div className="max-w-3xl">
          <span className="eyebrow">{eyebrow}</span>
          <h1 className="mt-4 text-[1.85rem] font-extrabold leading-[1.1] text-ink-900 sm:mt-5 sm:text-4xl lg:text-5xl">
            {title}
          </h1>
          {subtitle ? (
            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-ink-500 sm:mt-5 sm:text-base lg:text-lg">
              {subtitle}
            </p>
          ) : null}
          {children ? <div className="mt-6 sm:mt-8">{children}</div> : null}
        </div>
      </div>
    </section>
  );
}
