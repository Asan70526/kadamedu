'use client';

import { Moon, Sun } from 'lucide-react';
import type { Dictionary } from '@/lib/i18n';
import { useTheme } from './theme-provider';

export function ThemeToggle({ dict, compact = false }: { dict: Dictionary; compact?: boolean }) {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === 'dark';
  const label = isDark ? dict.common.themeLight : dict.common.themeDark;

  return (
    <button
      type="button"
      onClick={toggleTheme}
      className={`inline-flex items-center justify-center rounded-full border border-ink-200 text-ink-700 transition hover:bg-ink-50 ${
        compact ? 'h-10 w-10' : 'h-9 w-9'
      }`}
      aria-label={`${dict.common.theme}: ${label}`}
      title={label}
    >
      {isDark ? <Sun className="h-4 w-4" aria-hidden /> : <Moon className="h-4 w-4" aria-hidden />}
    </button>
  );
}
