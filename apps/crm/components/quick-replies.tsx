'use client';

import { FormEvent, useEffect, useState } from 'react';
import { Plus, Trash2, X, Zap } from 'lucide-react';

const STORAGE_KEY = 'kadamedu_crm_quick_replies';

const DEFAULT_REPLIES = [
  'Здравствуйте! Спасибо за обращение в KADAMEDU. Чем могу помочь?',
  'Подскажите, пожалуйста, сколько лет ребёнку и какое направление вас интересует?',
  'Приглашаем на бесплатное пробное занятие. Какой день и время вам удобны?',
  'Спасибо! Записал(а) вас. Накануне пришлём напоминание.',
  'Уточню информацию и вернусь к вам в течение часа.',
];

export function loadQuickReplies(): string[] {
  if (typeof window === 'undefined') return DEFAULT_REPLIES;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_REPLIES;
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed) && parsed.every((item) => typeof item === 'string')) return parsed;
  } catch {
    /* fall back to defaults */
  }
  return DEFAULT_REPLIES;
}

function saveQuickReplies(items: string[]) {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
}

type Props = {
  /** Text after a leading "/" in the composer, used to filter the list. */
  query: string;
  onPick: (text: string) => void;
  onClose: () => void;
};

/** Saved reply templates (kept in this browser), inserted into the composer. */
export function QuickReplies({ query, onPick, onClose }: Props) {
  const [items, setItems] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');

  useEffect(() => {
    setItems(loadQuickReplies());
  }, []);

  function update(next: string[]) {
    setItems(next);
    saveQuickReplies(next);
  }

  function onAdd(event: FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text) return;
    update([text, ...items.filter((item) => item !== text)]);
    setDraft('');
    setAdding(false);
  }

  const needle = query.trim().toLowerCase();
  const visible = needle ? items.filter((item) => item.toLowerCase().includes(needle)) : items;

  return (
    <div className="mb-2 overflow-hidden rounded-xl border border-[#d1d7db] bg-white shadow-lg dark:border-[#222d34] dark:bg-[#111b21]">
      <div className="flex items-center justify-between border-b border-[#e9edef] px-3 py-2 dark:border-[#222d34]">
        <p className="flex items-center gap-1.5 text-xs font-semibold text-[#54656f] dark:text-[#aebac1]">
          <Zap className="h-3.5 w-3.5 text-amber-500" />
          Быстрые ответы
          <span className="font-normal text-[#8696a0]">· наберите «/» в поле ввода</span>
        </p>
        <div className="flex items-center gap-1">
          <button
            type="button"
            title="Добавить шаблон"
            onClick={() => setAdding((v) => !v)}
            className="rounded-full p-1.5 text-[#54656f] hover:bg-black/5 dark:text-[#aebac1] dark:hover:bg-white/5"
          >
            <Plus className="h-4 w-4" />
          </button>
          <button
            type="button"
            title="Закрыть"
            onClick={onClose}
            className="rounded-full p-1.5 text-[#54656f] hover:bg-black/5 dark:text-[#aebac1] dark:hover:bg-white/5"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {adding ? (
        <form onSubmit={onAdd} className="flex gap-2 border-b border-[#e9edef] p-2 dark:border-[#222d34]">
          <textarea
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={2}
            placeholder="Текст шаблона"
            className="flex-1 resize-none rounded-lg bg-[#f0f2f5] px-2.5 py-2 text-sm text-ink-900 outline-none dark:bg-[#2a3942] dark:text-[#e9edef]"
          />
          <button
            type="submit"
            disabled={!draft.trim()}
            className="self-end rounded-lg bg-[#00a884] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
          >
            Сохранить
          </button>
        </form>
      ) : null}

      <ul className="max-h-52 overflow-y-auto py-1">
        {visible.length === 0 ? (
          <li className="px-3 py-3 text-center text-xs text-[#8696a0]">Нет подходящих шаблонов</li>
        ) : (
          visible.map((item) => (
            <li key={item} className="group flex items-start gap-1 px-1">
              <button
                type="button"
                onClick={() => onPick(item)}
                className="flex-1 rounded-lg px-2.5 py-2 text-left text-sm text-ink-800 hover:bg-[#f0f2f5] dark:text-[#e9edef] dark:hover:bg-[#202c33]"
              >
                {item}
              </button>
              <button
                type="button"
                title="Удалить шаблон"
                onClick={() => update(items.filter((row) => row !== item))}
                className="mt-1.5 rounded-full p-1.5 text-[#8696a0] opacity-0 hover:text-red-500 group-hover:opacity-100"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </li>
          ))
        )}
      </ul>
    </div>
  );
}
