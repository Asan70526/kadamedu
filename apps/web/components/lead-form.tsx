'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, ChevronDown, Loader2, Lock, Send } from 'lucide-react';
import type { Dictionary, Locale } from '@/lib/i18n';
import { tuitionNote } from '@/lib/tuition';

const API_URL = (
  process.env.NEXT_PUBLIC_API_URL || 'https://api.kadamedu.site/api/v1'
).replace(/\/+$/, '');

interface Option {
  id: string;
  title: string;
  slug?: string;
}

interface LeadFormProps {
  locale: Locale;
  dict: Dictionary;
  courses: Option[];
  branches: Option[];
  title?: string;
  subtitle?: string;
  compact?: boolean;
  defaultCourseId?: string;
}

type Status = 'idle' | 'submitting' | 'success' | 'error';

interface FormValues {
  parentName: string;
  phone: string;
  childName: string;
  childAge: string;
  courseId: string;
  branchId: string;
  comment: string;
  consent: boolean;
  website: string;
}

const EMPTY: FormValues = {
  parentName: '',
  phone: '',
  childName: '',
  childAge: '',
  courseId: '',
  branchId: '',
  comment: '',
  consent: false,
  website: '',
};

export function LeadForm({
  locale,
  dict,
  courses,
  branches,
  title,
  subtitle,
  compact = false,
  defaultCourseId,
}: LeadFormProps) {
  const uid = useId();
  const startedAt = useRef(0);
  const [values, setValues] = useState<FormValues>({
    ...EMPTY,
    courseId: defaultCourseId ?? '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<Status>('idle');
  const [serverError, setServerError] = useState('');

  useEffect(() => {
    startedAt.current = Date.now();
  }, []);

  useEffect(() => {
    if (status !== 'success') return;
    startedAt.current = Date.now();
  }, [status]);

  const fieldId = (name: keyof FormValues) => `${uid}-${name}`;
  const noOptions = courses.length === 0 || branches.length === 0;

  function update<K extends keyof FormValues>(name: K, value: FormValues[K]) {
    setValues((current) => ({ ...current, [name]: value }));
    setErrors((current) => {
      if (!current[name]) return current;
      const next = { ...current };
      delete next[name];
      return next;
    });
  }

  function validate(): Record<string, string> {
    const next: Record<string, string> = {};
    if (values.parentName.trim().length < 2) next.parentName = dict.form.required;
    if (values.childName.trim().length < 2) next.childName = dict.form.required;

    const digits = values.phone.replace(/\D/g, '');
    if (!digits) next.phone = dict.form.required;
    else if (digits.length < 10 || digits.length > 15) next.phone = dict.form.invalidPhone;

    const age = Number(values.childAge);
    if (!values.childAge) next.childAge = dict.form.required;
    else if (!Number.isInteger(age) || age < 3 || age > 18) next.childAge = dict.form.invalidAge;

    if (!values.courseId) next.courseId = dict.form.required;
    if (!values.branchId) next.branchId = dict.form.required;
    if (!values.consent) next.consent = dict.form.required;

    return next;
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status === 'submitting') return;

    const validation = validate();
    if (Object.keys(validation).length > 0) {
      setErrors(validation);
      setServerError('');
      const first = Object.keys(validation)[0];
      if (first) document.getElementById(fieldId(first as keyof FormValues))?.focus();
      return;
    }

    // Honeypot: bots fill hidden inputs. Pretend success without touching the API.
    if (values.website.trim()) {
      setStatus('success');
      return;
    }

    setStatus('submitting');
    setServerError('');

    try {
      const response = await fetch(`${API_URL}/public/leads`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          parentName: values.parentName.trim(),
          phone: values.phone.trim(),
          childName: values.childName.trim(),
          childAge: Number(values.childAge),
          courseId: values.courseId,
          branchId: values.branchId,
          ...(values.comment.trim() ? { comment: values.comment.trim() } : {}),
          locale,
          consent: true,
          website: '',
          formStartedAt: startedAt.current || Date.now() - 5000,
        }),
      });

      if (!response.ok) {
        let message = '';
        try {
          const body = (await response.json()) as { message?: string | string[] };
          message = Array.isArray(body.message) ? body.message.join(' ') : (body.message ?? '');
        } catch {
          message = '';
        }
        setServerError(message);
        setStatus('error');
        return;
      }

      setValues({ ...EMPTY, courseId: defaultCourseId ?? '' });
      setErrors({});
      setStatus('success');
    } catch {
      setStatus('error');
    }
  }

  if (status === 'success') {
    return (
      <div className="rounded-[2rem] border border-emerald-200 bg-emerald-50/60 p-8 text-center sm:p-10">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-600 text-white">
          <CheckCircle2 className="h-7 w-7" aria-hidden />
        </span>
        <h3 className="mt-6 text-2xl font-extrabold text-ink-900">{dict.form.successTitle}</h3>
        <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-ink-600">
          {dict.form.successText}
        </p>
        <button
          type="button"
          onClick={() => setStatus('idle')}
          className="mt-7 inline-flex items-center gap-2 rounded-full border border-emerald-300 bg-card px-5 py-2.5 text-sm font-bold text-emerald-800 transition hover:bg-emerald-50"
        >
          {dict.form.successAgain}
        </button>
      </div>
    );
  }

  const inputClass = (name: keyof FormValues) =>
    `mt-1.5 w-full rounded-xl border bg-card px-3.5 py-3 text-sm text-ink-900 shadow-sm outline-none transition placeholder:text-ink-400 focus:border-brand-500 focus:ring-4 focus:ring-brand-100 ${
      errors[name] ? 'border-red-300' : 'border-ink-200'
    }`;

  return (
    <div className={`rounded-[2rem] border border-ink-200 bg-card shadow-soft ${compact ? 'p-6' : 'p-6 sm:p-8'}`}>
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
          <Send className="h-5 w-5" aria-hidden />
        </span>
        <div>
          <h3 className="text-xl font-extrabold text-ink-900">{title ?? dict.form.title}</h3>
          <p className="mt-1 text-sm leading-relaxed text-ink-500">{subtitle ?? dict.form.subtitle}</p>
        </div>
      </div>

      {status === 'error' ? (
        <div
          role="alert"
          className="mt-5 flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <div>
            <p className="font-bold">{dict.form.errorTitle}</p>
            <p className="mt-0.5 text-red-700">{serverError || dict.form.errorText}</p>
            <button
              type="button"
              onClick={() => setStatus('idle')}
              className="mt-2 font-bold underline underline-offset-2"
            >
              {dict.form.retry}
            </button>
          </div>
        </div>
      ) : null}

      {noOptions ? (
        <p className="mt-5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          {courses.length === 0 ? dict.form.noCourses : dict.form.noBranches}
        </p>
      ) : null}

      <form onSubmit={handleSubmit} className="mt-6 grid gap-4" noValidate>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor={fieldId('parentName')} className="text-xs font-bold text-ink-700">
              {dict.form.parentName} <span className="text-red-500">*</span>
            </label>
            <input
              id={fieldId('parentName')}
              name="parentName"
              type="text"
              autoComplete="name"
              maxLength={120}
              value={values.parentName}
              onChange={(event) => update('parentName', event.target.value)}
              placeholder={dict.form.parentNamePlaceholder}
              aria-invalid={Boolean(errors.parentName)}
              aria-describedby={errors.parentName ? `${fieldId('parentName')}-error` : undefined}
              className={inputClass('parentName')}
            />
            {errors.parentName ? (
              <p id={`${fieldId('parentName')}-error`} className="mt-1 text-xs font-semibold text-red-600">
                {errors.parentName}
              </p>
            ) : null}
          </div>

          <div>
            <label htmlFor={fieldId('phone')} className="text-xs font-bold text-ink-700">
              {dict.form.phone} <span className="text-red-500">*</span>
            </label>
            <input
              id={fieldId('phone')}
              name="phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              maxLength={25}
              value={values.phone}
              onChange={(event) => update('phone', event.target.value)}
              placeholder={dict.form.phonePlaceholder}
              aria-invalid={Boolean(errors.phone)}
              aria-describedby={errors.phone ? `${fieldId('phone')}-error` : undefined}
              className={inputClass('phone')}
            />
            {errors.phone ? (
              <p id={`${fieldId('phone')}-error`} className="mt-1 text-xs font-semibold text-red-600">
                {errors.phone}
              </p>
            ) : null}
          </div>

          <div>
            <label htmlFor={fieldId('childName')} className="text-xs font-bold text-ink-700">
              {dict.form.childName} <span className="text-red-500">*</span>
            </label>
            <input
              id={fieldId('childName')}
              name="childName"
              type="text"
              maxLength={120}
              value={values.childName}
              onChange={(event) => update('childName', event.target.value)}
              placeholder={dict.form.childNamePlaceholder}
              aria-invalid={Boolean(errors.childName)}
              aria-describedby={errors.childName ? `${fieldId('childName')}-error` : undefined}
              className={inputClass('childName')}
            />
            {errors.childName ? (
              <p id={`${fieldId('childName')}-error`} className="mt-1 text-xs font-semibold text-red-600">
                {errors.childName}
              </p>
            ) : null}
          </div>

          <div>
            <label htmlFor={fieldId('childAge')} className="text-xs font-bold text-ink-700">
              {dict.form.childAge} <span className="text-red-500">*</span>
            </label>
            <div className="relative">
              <select
                id={fieldId('childAge')}
                name="childAge"
                value={values.childAge}
                onChange={(event) => update('childAge', event.target.value)}
                aria-invalid={Boolean(errors.childAge)}
                aria-describedby={errors.childAge ? `${fieldId('childAge')}-error` : undefined}
                className={`${inputClass('childAge')} appearance-none pr-10`}
              >
                <option value="">{dict.form.childAgePlaceholder}</option>
                {Array.from({ length: 16 }, (_, index) => index + 3).map((age) => (
                  <option key={age} value={age}>
                    {age} {dict.common.years}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400"
                aria-hidden
              />
            </div>
            {errors.childAge ? (
              <p id={`${fieldId('childAge')}-error`} className="mt-1 text-xs font-semibold text-red-600">
                {errors.childAge}
              </p>
            ) : null}
          </div>

          <div>
            <label htmlFor={fieldId('courseId')} className="text-xs font-bold text-ink-700">
              {dict.form.course} <span className="text-red-500">*</span>
            </label>
            <div className="relative">
              <select
                id={fieldId('courseId')}
                name="courseId"
                value={values.courseId}
                onChange={(event) => update('courseId', event.target.value)}
                aria-invalid={Boolean(errors.courseId)}
                aria-describedby={errors.courseId ? `${fieldId('courseId')}-error` : undefined}
                className={`${inputClass('courseId')} appearance-none pr-10`}
              >
                <option value="">{dict.form.coursePlaceholder}</option>
                {courses.map((course) => (
                  <option key={course.id} value={course.id}>
                    {course.title}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400"
                aria-hidden
              />
            </div>
            {errors.courseId ? (
              <p id={`${fieldId('courseId')}-error`} className="mt-1 text-xs font-semibold text-red-600">
                {errors.courseId}
              </p>
            ) : null}
            {values.courseId ? (
              <p className="mt-2 text-xs leading-relaxed text-ink-500">
                {tuitionNote(locale, courses.find((course) => course.id === values.courseId)?.slug)}
              </p>
            ) : null}
          </div>

          <div>
            <label htmlFor={fieldId('branchId')} className="text-xs font-bold text-ink-700">
              {dict.form.branch} <span className="text-red-500">*</span>
            </label>
            <div className="relative">
              <select
                id={fieldId('branchId')}
                name="branchId"
                value={values.branchId}
                onChange={(event) => update('branchId', event.target.value)}
                aria-invalid={Boolean(errors.branchId)}
                aria-describedby={errors.branchId ? `${fieldId('branchId')}-error` : undefined}
                className={`${inputClass('branchId')} appearance-none pr-10`}
              >
                <option value="">{dict.form.branchPlaceholder}</option>
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.title}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400"
                aria-hidden
              />
            </div>
            {errors.branchId ? (
              <p id={`${fieldId('branchId')}-error`} className="mt-1 text-xs font-semibold text-red-600">
                {errors.branchId}
              </p>
            ) : null}
          </div>
        </div>

        <div>
          <label htmlFor={fieldId('comment')} className="text-xs font-bold text-ink-700">
            {dict.form.comment}
          </label>
          <textarea
            id={fieldId('comment')}
            name="comment"
            rows={3}
            maxLength={1500}
            value={values.comment}
            onChange={(event) => update('comment', event.target.value)}
            placeholder={dict.form.commentPlaceholder}
            className={`${inputClass('comment')} resize-none`}
          />
        </div>

        <div className="hidden" aria-hidden="true">
          <label htmlFor={fieldId('website')}>Website</label>
          <input
            id={fieldId('website')}
            name="website"
            type="text"
            tabIndex={-1}
            autoComplete="off"
            value={values.website}
            onChange={(event) => update('website', event.target.value)}
          />
        </div>

        <div>
          <label className="flex cursor-pointer items-start gap-3 text-xs leading-relaxed text-ink-600">
            <input
              type="checkbox"
              name="consent"
              checked={values.consent}
              onChange={(event) => update('consent', event.target.checked)}
              aria-invalid={Boolean(errors.consent)}
              aria-describedby={errors.consent ? `${fieldId('consent')}-error` : undefined}
              className="mt-0.5 h-4 w-4 rounded border-ink-300 text-brand-600 accent-brand-600"
            />
            <span>
              {dict.form.consent}{' '}
              <Link
                href={`/${locale}/privacy`}
                className="font-bold text-brand-700 underline underline-offset-2"
                target="_blank"
              >
                {dict.form.consentLink}
              </Link>
            </span>
          </label>
          {errors.consent ? (
            <p id={`${fieldId('consent')}-error`} className="mt-1 text-xs font-semibold text-red-600">
              {errors.consent}
            </p>
          ) : null}
        </div>

        <button
          type="submit"
          disabled={status === 'submitting' || noOptions}
          className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-brand-600 px-6 py-3.5 text-sm font-bold text-white shadow-sm shadow-brand-600/20 transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {status === 'submitting' ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              {dict.form.submitting}
            </>
          ) : (
            <>
              {dict.form.submit}
              <Send className="h-4 w-4" aria-hidden />
            </>
          )}
        </button>

        <p className="flex items-center justify-center gap-1.5 text-center text-[0.72rem] text-ink-400">
          <Lock className="h-3.5 w-3.5" aria-hidden />
          {dict.form.privacyNote}
        </p>
      </form>
    </div>
  );
}
