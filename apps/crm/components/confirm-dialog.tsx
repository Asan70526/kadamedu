'use client';

import { LoaderCircle } from 'lucide-react';

type Props = {
  open: boolean;
  title?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

export function ConfirmDialog({
  open,
  title = 'Подтвердите действие',
  message,
  confirmLabel = 'Удалить',
  cancelLabel = 'Отмена',
  danger = true,
  loading = false,
  onConfirm,
  onCancel,
}: Props) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
      <button
        type="button"
        className="absolute inset-0 bg-ink-950/45 backdrop-blur-[2px]"
        aria-label="Закрыть"
        disabled={loading}
        onClick={onCancel}
      />
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        aria-describedby="confirm-dialog-desc"
        className="relative w-full max-w-sm overflow-hidden rounded-2xl border border-ink-200 bg-card shadow-[0_24px_60px_-12px_rgba(15,23,42,0.45)]"
      >
        <div className="border-b border-ink-100 bg-gradient-to-b from-ink-50 to-card px-5 py-4">
          <p id="confirm-dialog-title" className="text-base font-bold text-ink-900">
            {title}
          </p>
          <p id="confirm-dialog-desc" className="mt-1.5 text-sm leading-relaxed text-ink-600">
            {message}
          </p>
        </div>
        <div className="flex items-center justify-end gap-2 px-5 py-4">
          <button
            type="button"
            disabled={loading}
            onClick={onCancel}
            className="rounded-full border border-ink-200 bg-card px-4 py-2 text-sm font-semibold text-ink-700 transition hover:bg-ink-50 disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={onConfirm}
            className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold text-white transition disabled:opacity-60 ${
              danger
                ? 'bg-red-600 shadow-sm shadow-red-600/25 hover:bg-red-700'
                : 'bg-brand-600 shadow-sm shadow-brand-600/25 hover:bg-brand-700'
            }`}
          >
            {loading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : null}
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
