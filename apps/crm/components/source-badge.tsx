'use client';

import { Camera, Globe, MessageCircle, Phone, Send, Users } from 'lucide-react';
import { sourceLabel } from '@/lib/labels';

const META: Record<
  string,
  { className: string; icon: typeof Globe }
> = {
  SITE: { className: 'bg-sky-50 text-sky-700', icon: Globe },
  WHATSAPP: { className: 'bg-emerald-50 text-emerald-700', icon: Phone },
  INSTAGRAM: { className: 'bg-pink-50 text-pink-700', icon: Camera },
  TELEGRAM: { className: 'bg-blue-50 text-blue-700', icon: Send },
  MANUAL: { className: 'bg-ink-100 text-ink-600', icon: MessageCircle },
  REFERRAL: { className: 'bg-violet-50 text-violet-700', icon: Users },
};

export function SourceBadge({ source }: { source: string }) {
  const meta = META[source] ?? META.MANUAL;
  const Icon = meta.icon;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${meta.className}`}
    >
      <Icon className="h-3 w-3" />
      {sourceLabel(source)}
    </span>
  );
}
