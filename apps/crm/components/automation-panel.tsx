'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { CheckCircle2, LoaderCircle, Zap } from 'lucide-react';
import {
  fetchAiSettings,
  fetchAiStatus,
  fetchAutomationRules,
  probeAi,
  saveOquInstructions,
  smokeAi,
  updateAiSettings,
  type AiSettingsDto,
  type AiStatusDto,
  type AutomationRule,
} from '@/lib/api';

type Props = { token: string; canWrite?: boolean };

const DEFAULT_MODEL = 'gpt-6-luna';
const DEFAULT_BASE = 'https://api.openai.com/v1';

export function AutomationPanel({ token, canWrite = false }: Props) {
  const [rules, setRules] = useState<AutomationRule[]>([]);
  const [status, setStatus] = useState<AiStatusDto | null>(null);
  const [settings, setSettings] = useState<AiSettingsDto | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState(DEFAULT_MODEL);
  const [baseUrl, setBaseUrl] = useState(DEFAULT_BASE);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [ok, setOk] = useState('');
  const [error, setError] = useState('');
  const [oquText, setOquText] = useState('');
  const [oquSaving, setOquSaving] = useState(false);
  const [oquSaved, setOquSaved] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [rulesRes, statusRes, settingsRes] = await Promise.allSettled([
        fetchAutomationRules(token),
        fetchAiStatus(token),
        fetchAiSettings(token),
      ]);
      if (rulesRes.status === 'fulfilled') setRules(rulesRes.value);
      else setRules([]);
      if (statusRes.status === 'fulfilled') setStatus(statusRes.value);
      if (settingsRes.status === 'fulfilled') {
        setSettings(settingsRes.value);
        setOquText(settingsRes.value.oquParentInstructions ?? '');
        setModel(settingsRes.value.model || DEFAULT_MODEL);
        setBaseUrl(settingsRes.value.baseUrl || DEFAULT_BASE);
      } else if (statusRes.status === 'fulfilled') {
        setModel(statusRes.value.model || DEFAULT_MODEL);
        setBaseUrl(statusRes.value.baseUrl || DEFAULT_BASE);
      }
      const firstErr = [rulesRes, statusRes, settingsRes].find((r) => r.status === 'rejected') as
        | PromiseRejectedResult
        | undefined;
      if (settingsRes.status === 'rejected') {
        setError(
          firstErr?.reason instanceof Error
            ? firstErr.reason.message
            : 'Не удалось загрузить настройки AI',
        );
      } else if (rulesRes.status === 'rejected' && rulesRes.reason instanceof Error) {
        // Non-fatal: rules missing must not block saving the API key.
        console.warn(rulesRes.reason.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить автоматизацию');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function onSaveOpenAi(event: FormEvent) {
    event.preventDefault();
    if (!canWrite) return;
    setSaving(true);
    setOk('');
    setError('');
    try {
      const handoffKeywords = Array.isArray(settings?.handoffKeywords)
        ? settings.handoffKeywords.filter((item) => typeof item === 'string' && item.trim())
        : [];
      const updated = await updateAiSettings(token, {
        enabled: true,
        provider: 'openai',
        baseUrl: baseUrl.trim() || DEFAULT_BASE,
        model: model.trim() || DEFAULT_MODEL,
        apiKey: apiKey.trim() || undefined,
        temperature: settings?.temperature ?? 0.3,
        systemPromptRu: settings?.systemPromptRu || '',
        systemPromptKk: settings?.systemPromptKk || '',
        defaultMode: 'AUTO',
        workingHoursStart: settings?.workingHoursStart || '09:00',
        workingHoursEnd: settings?.workingHoursEnd || '20:00',
        handoffKeywords,
        maxAutoMessages: settings?.maxAutoMessages || 40,
        dailyRequestCap: settings?.dailyRequestCap || 800,
      });
      setSettings(updated);
      setApiKey('');
      const probeDetail = updated.probe
        ? updated.probe.ok
          ? ` Probe OK: ${updated.probe.detail}`
          : ` Probe FAIL: ${updated.probe.detail}`
        : '';
      setOk(`Сохранено: ${updated.model}, AUTO включён.${probeDetail}`);
      setStatus(await fetchAiStatus(token));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сохранить OpenAI');
    } finally {
      setSaving(false);
    }
  }

  async function onProbe() {
    setError('');
    setOk('');
    try {
      const result = await probeAi(token);
      if (result.ok) setOk(result.detail);
      else setError(result.detail);
      setStatus(await fetchAiStatus(token));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Probe failed');
    }
  }

  async function onSmoke() {
    setError('');
    setOk('');
    try {
      const result = await smokeAi(token);
      setStatus(result.status);
      if (result.readyForLiveMessenger) {
        setOk('Smoke OK — можно писать в Instagram/WhatsApp для живого автоответа.');
      } else {
        setError(
          `Smoke: AI ${result.status.ready ? 'ready' : 'not ready'}; probe ${result.probe.ok ? 'ok' : result.probe.detail}`,
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Smoke failed');
    }
  }

  if (loading) {
    return (
      <div className="flex h-40 items-center justify-center text-sm text-ink-400">
        <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
        Загрузка…
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wide text-brand-700">Автоматизация</p>
        <h1 className="mt-1 flex items-center gap-2 text-2xl font-semibold text-ink-900">
          <Zap className="h-6 w-6 text-brand-600" />
          AI и сценарии 24/7
        </h1>
        <p className="mt-1 text-sm text-ink-500">
          Сценарии всегда включены. Подключите OpenAI (`gpt-6-luna`) — менеджер ответит в мессенджерах без браузера.
        </p>
      </header>

      {error ? <p className="text-sm font-medium text-red-600">{error}</p> : null}
      {ok ? <p className="text-sm font-medium text-emerald-700">{ok}</p> : null}

      <section className="crm-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-bold text-ink-900">Статус AI</h2>
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${
              status?.ready ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'
            }`}
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            {status?.ready ? 'Готов' : status?.reason || 'Не готов'}
          </span>
        </div>
        <dl className="mt-3 grid gap-2 text-sm text-ink-600 sm:grid-cols-2">
          <div>
            <dt className="text-xs text-ink-400">Провайдер</dt>
            <dd className="font-semibold text-ink-900">{status?.provider || 'openai'}</dd>
          </div>
          <div>
            <dt className="text-xs text-ink-400">Модель</dt>
            <dd className="font-semibold text-ink-900">{status?.model || '—'}</dd>
          </div>
          <div>
            <dt className="text-xs text-ink-400">API key</dt>
            <dd className="font-semibold text-ink-900">{status?.hasApiKey ? 'задан' : 'не задан'}</dd>
          </div>
          <div>
            <dt className="text-xs text-ink-400">Режим</dt>
            <dd className="font-semibold text-ink-900">{status?.defaultMode || 'AUTO'}</dd>
          </div>
          <div>
            <dt className="text-xs text-ink-400">Лимит запросов / сутки</dt>
            <dd className="font-semibold text-ink-900">
              {status?.dailyRequestUsed ?? 0}/{status?.dailyRequestCap ?? 800}
            </dd>
          </div>
        </dl>
        {canWrite ? (
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void onProbe()}
              className="rounded-full border border-ink-200 px-4 py-2 text-sm font-semibold text-ink-800 hover:bg-ink-50"
            >
              Проверить модель
            </button>
            <button
              type="button"
              onClick={() => void onSmoke()}
              className="rounded-full border border-ink-200 px-4 py-2 text-sm font-semibold text-ink-800 hover:bg-ink-50"
            >
              Smoke воронки
            </button>
          </div>
        ) : null}
      </section>

      <section className="crm-card p-5">
        <h2 className="text-sm font-bold text-ink-900">OpenAI / Luna</h2>
        <p className="mt-1 text-xs text-ink-500">
          Model ID: <code>gpt-6-luna</code>, Base URL: <code>https://api.openai.com/v1</code>. Ключ только на
          сервере (шифруется). Если Luna недоступна в аккаунте — укажите <code>gpt-4o-mini</code>.
        </p>
        <form onSubmit={onSaveOpenAi} className="mt-4 space-y-3">
          <label className="block text-sm font-semibold text-ink-700">
            API key
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={settings?.hasApiKey ? '•••••••• (оставьте пустым, чтобы не менять)' : 'sk-...'}
              className="crm-input mt-1"
              disabled={!canWrite}
              autoComplete="off"
            />
          </label>
          <label className="block text-sm font-semibold text-ink-700">
            Модель
            <input
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="crm-input mt-1"
              disabled={!canWrite}
              placeholder={DEFAULT_MODEL}
            />
          </label>
          <label className="block text-sm font-semibold text-ink-700">
            Base URL
            <input
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              className="crm-input mt-1"
              disabled={!canWrite}
            />
          </label>
          {canWrite ? (
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-full bg-brand-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-brand-700 disabled:opacity-60"
            >
              {saving ? <LoaderCircle className="h-4 w-4 animate-spin" /> : null}
              Сохранить и включить AUTO
            </button>
          ) : (
            <p className="text-xs text-ink-400">Только ADMIN может менять ключ.</p>
          )}
        </form>
      </section>

      <section className="crm-card p-5">
        <h2 className="text-sm font-bold text-ink-900">Инструкция по OQU для родителей</h2>
        <p className="mt-1 text-xs text-ink-500">
          По этому тексту ИИ отвечает родителям в напоминании «Подпись посещения OQU»: как войти, где подписать
          табель, что делать, если не видно табеля или забыт пароль. Чего нет в инструкции — ИИ передаст менеджеру.
        </p>
        <textarea
          value={oquText}
          onChange={(e) => {
            setOquText(e.target.value);
            setOquSaved(false);
          }}
          rows={8}
          disabled={!canWrite}
          placeholder={'1. Откройте https://oqu-qosymsha.edu.kz/kz/krg и войдите через ЭЦП или по SMS…\n2. …'}
          className="crm-input mt-3 min-h-[160px]"
        />
        {canWrite ? (
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              disabled={oquSaving}
              onClick={async () => {
                setOquSaving(true);
                setError('');
                try {
                  const saved = await saveOquInstructions(token, oquText);
                  setOquText(saved.oquParentInstructions);
                  setOquSaved(true);
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Не удалось сохранить инструкцию');
                } finally {
                  setOquSaving(false);
                }
              }}
              className="btn btn-secondary btn-sm"
            >
              {oquSaving ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : null}
              Сохранить инструкцию
            </button>
            {oquSaved ? <span className="text-xs text-emerald-700">Сохранено</span> : null}
          </div>
        ) : null}
      </section>

      <section className="crm-card p-5">
        <h2 className="text-sm font-bold text-ink-900">Сценарии</h2>
        <p className="mt-1 text-xs text-ink-500">Всегда включены — отключить нельзя.</p>
        <ul className="mt-3 space-y-2">
          {rules.map((rule) => (
            <li
              key={rule.key}
              className="flex items-start justify-between gap-3 rounded-xl border border-ink-100 px-3 py-2.5"
            >
              <div>
                <p className="text-sm font-semibold text-ink-900">{rule.name}</p>
                <p className="text-xs text-ink-500">{rule.description || rule.key}</p>
              </div>
              <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-1 text-[11px] font-bold text-emerald-700">
                ON
              </span>
            </li>
          ))}
          {rules.length === 0 ? (
            <p className="text-sm text-ink-400">Правила появятся после seed базы.</p>
          ) : null}
        </ul>
      </section>
    </div>
  );
}
