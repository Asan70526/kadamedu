import {
  BookOpen,
  Bot,
  Calculator,
  Code2,
  Crown,
  Languages,
  Palette,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';

const ICONS: Record<string, LucideIcon> = {
  calculator: Calculator,
  bot: Bot,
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
