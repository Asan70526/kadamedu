'use client';

import { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';
import { getBranchOpenStatus } from '@/lib/branch-hours';
import type { Dictionary } from '@/lib/i18n';

export function BranchOpenStatus({
  dict,
  tone = 'default',
}: {
  dict: Dictionary;
  tone?: 'default' | 'inverse';
}) {
  const [status, setStatus] = useState(() => getBranchOpenStatus());

  useEffect(() => {
    const tick = () => setStatus(getBranchOpenStatus());
    tick();
    const id = window.setInterval(tick, 30_000);
    return () => window.clearInterval(id);
  }, []);

  const b = dict.branches;

  const inverse = tone === 'inverse';

  return (
    <div
      className={
        inverse
          ? 'rounded-2xl border border-white/10 bg-white/5 px-3.5 py-3'
          : 'rounded-2xl border border-ink-100 bg-ink-50/80 px-3.5 py-3'
      }
    >
      <div className="flex items-start gap-2.5">
        <Clock
          className={`mt-0.5 h-4 w-4 shrink-0 ${status.isOpen ? 'text-emerald-500' : 'text-orange-500'}`}
          aria-hidden
        />
        <div className="min-w-0">
          <p className={`text-sm font-extrabold ${inverse ? 'text-white' : 'text-ink-900'}`}>
            {status.isOpen ? b.statusOpen : b.statusClosed}
          </p>
          <p className={`mt-0.5 text-xs ${inverse ? 'text-white/65' : 'text-ink-500'}`}>
            {status.isOpen
              ? `${b.statusUntil} ${status.closesAt}`
              : `${b.statusOpensAt} ${status.opensAt}`}
          </p>
        </div>
      </div>

      <dl className={`mt-3 grid gap-1.5 border-t pt-3 text-sm ${inverse ? 'border-white/10' : 'border-ink-200/70'}`}>
        <div className="flex items-center justify-between gap-3">
          <dt className={inverse ? 'text-white/65' : 'text-ink-500'}>{b.scheduleWeekdays}</dt>
          <dd className={`font-bold ${inverse ? 'text-white' : 'text-ink-900'}`}>
            {status.opensAt}–{status.closesAt}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt className={inverse ? 'text-white/65' : 'text-ink-500'}>{b.scheduleWeekend}</dt>
          <dd className={`font-bold ${inverse ? 'text-white' : 'text-ink-900'}`}>{b.dayOff}</dd>
        </div>
      </dl>
    </div>
  );
}
