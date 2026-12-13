import {
  BookOpen,
  Bot,
  Calculator,
  Code2,
  Crown,
  Languages,
  Monitor,
  Palette,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';

const ICONS: Record<string, LucideIcon> = {
  calculator: Calculator,
  bot: Bot,
  monitor: Monitor,
  languages: Languages,
  'book-open': BookOpen,
  code: Code2,
  crown: Crown,
  palette: Palette,
};

export function CourseIcon({
  name,
  className = 'h-6 w-6',
}: {
  name?: string | null;
  className?: string;
}) {
  const Icon = (name && ICONS[name]) || Sparkles;
  return <Icon className={className} aria-hidden />;
}
