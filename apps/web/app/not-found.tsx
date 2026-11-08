import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="flex min-h-screen items-center justify-center px-6 py-24">
      <div className="max-w-md text-center">
        <p className="text-sm font-bold uppercase tracking-[0.18em] text-brand-600">404</p>
        <h1 className="mt-4 text-3xl font-extrabold text-ink-900">Страница не найдена</h1>
        <p className="mt-3 text-ink-500">
          Возможно, ссылка устарела. Вернитесь на главную или свяжитесь с нами.
        </p>
        <Link
          href="/ru"
          className="mt-8 inline-flex items-center justify-center rounded-full bg-brand-600 px-6 py-3 text-sm font-bold text-white transition hover:bg-brand-700"
        >
          На главную
        </Link>
      </div>
    </div>
  );
}
