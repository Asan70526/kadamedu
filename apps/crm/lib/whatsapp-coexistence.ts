import {
  completeWhatsAppCoexistence,
  fetchWhatsAppEmbeddedSignupConfig,
  type WhatsAppEmbeddedSignupConfig,
} from '@/lib/api';

type FbAuthResponse = {
  code?: string;
};

type FbLoginResponse = {
  authResponse?: FbAuthResponse | null;
  status?: string;
};

type FbSdk = {
  init: (options: {
    appId: string;
    cookie?: boolean;
    xfbml?: boolean;
    version: string;
  }) => void;
  login: (
    callback: (response: FbLoginResponse) => void,
    options: Record<string, unknown>,
  ) => void;
};

declare global {
  interface Window {
    FB?: FbSdk;
    fbAsyncInit?: () => void;
  }
}

type SessionInfo = {
  type?: string;
  event?: string;
  data?: {
    waba_id?: string;
    phone_number_id?: string;
    wabaId?: string;
    phoneNumberId?: string;
  };
};

function loadFacebookSdk(locale = 'en_US'): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error('window unavailable'));
  if (window.FB) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const existing = document.getElementById('facebook-jssdk');
    if (existing) {
      const started = Date.now();
      const timer = window.setInterval(() => {
        if (window.FB) {
          window.clearInterval(timer);
          resolve();
        } else if (Date.now() - started > 12_000) {
          window.clearInterval(timer);
          reject(new Error('Facebook SDK не загрузился'));
        }
      }, 50);
      return;
    }

    window.fbAsyncInit = () => resolve();
    const script = document.createElement('script');
    script.id = 'facebook-jssdk';
    script.async = true;
    script.defer = true;
    script.crossOrigin = 'anonymous';
    script.src = `https://connect.facebook.net/${locale}/sdk.js`;
    script.onerror = () => reject(new Error('Не удалось загрузить Facebook SDK'));
    document.body.appendChild(script);
  });
}

function initFacebookSdk(config: WhatsAppEmbeddedSignupConfig) {
  if (!window.FB) throw new Error('Facebook SDK недоступен');
  window.FB.init({
    appId: config.appId,
    cookie: true,
    xfbml: false,
    version: config.sdkVersion || 'v21.0',
  });
}

function waitForCoexistenceSession(timeoutMs = 180_000): Promise<SessionInfo> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', onMessage);
      reject(new Error('Таймаут ожидания FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING'));
    }, timeoutMs);

    function onMessage(event: MessageEvent) {
      if (!String(event.origin || '').includes('facebook.com')) return;
      let payload: SessionInfo | null = null;
      try {
        payload = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
      } catch {
        return;
      }
      if (!payload || payload.type !== 'WA_EMBEDDED_SIGNUP') return;
      // Meta sends FINISH, FINISH_ONLY_WABA or FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING depending on the flow.
      if (!String(payload.event ?? '').startsWith('FINISH')) return;
      window.clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      resolve(payload);
    }

    window.addEventListener('message', onMessage);
  });
}

export async function launchWhatsAppCoexistenceOnboarding(token: string): Promise<{
  channelId: string;
  accountLabel: string | null;
}> {
  const config = await fetchWhatsAppEmbeddedSignupConfig(token);
  await loadFacebookSdk();
  initFacebookSdk(config);

  const sessionPromise = waitForCoexistenceSession(120_000);
  // If login fails we never await it: keep its timeout from surfacing as an unhandled rejection.
  sessionPromise.catch(() => undefined);

  // The code is bound to the exact redirect_uri the SDK put in its popup URL; Meta rejects the
  // exchange without it. Read it from the window.open call the SDK makes.
  let dialogRedirectUri: string | undefined;
  const nativeOpen = window.open;
  window.open = function patchedOpen(this: Window, ...args: Parameters<typeof window.open>) {
    try {
      const raw = args[0];
      if (raw) {
        const opened = new URL(String(raw), window.location.href);
        if (opened.hostname.endsWith('facebook.com')) {
          dialogRedirectUri = opened.searchParams.get('redirect_uri') ?? dialogRedirectUri;
        }
      }
    } catch {
      /* not a URL we care about */
    }
    return nativeOpen.apply(this, args);
  } as typeof window.open;

  const loginResponse = await new Promise<FbLoginResponse>((resolve, reject) => {
    if (!window.FB) {
      reject(new Error('Facebook SDK недоступен'));
      return;
    }
    window.FB.login((response) => resolve(response), {
      config_id: config.configId,
      response_type: 'code',
      override_default_response_type: true,
      extras: {
        setup: {},
        featureType: 'whatsapp_business_app_onboarding',
        // v3 session info: Meta's current Embedded Signup flow, which shows the
        // "connect your WhatsApp Business app" step and posts waba_id back to the page.
        sessionInfoVersion: '3',
      },
    });
  });

  window.open = nativeOpen;
  const code = loginResponse.authResponse?.code;
  if (!code) {
    throw new Error(
      'Facebook не дал войти, поэтому WhatsApp не подключён. Если в окне было «Функция недоступна» — приложение заблокировано или не настроено в Meta for Developers (см. подсказку ниже).',
    );
  }

  let session: SessionInfo = { event: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING' };
  try {
    // The session message normally arrives before the login callback; give it a few seconds at most.
    session = await Promise.race([
      sessionPromise,
      new Promise<SessionInfo>((_, reject) => window.setTimeout(() => reject(new Error('no session')), 5000)),
    ]);
  } catch {
    // Session info can race or omit phone_number_id; server discovers WABA via debug_token.
  }
  const wabaId = session.data?.waba_id || session.data?.wabaId;
  const phoneNumberId = session.data?.phone_number_id || session.data?.phoneNumberId;

  const result = await completeWhatsAppCoexistence(token, {
    code,
    wabaId,
    phoneNumberId,
    event: session.event || 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
    redirectUri: window.location.href,
    dialogRedirectUri,
  });

  return {
    channelId: result.channelId,
    accountLabel: result.accountLabel,
  };
}
