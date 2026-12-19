import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  coexistenceSignupConfig,
  exchangeEmbeddedSignupCode,
  resolveCoexistencePhone,
  subscribeWabaWebhooks,
} from '../src/modules/messaging/whatsapp-coexistence';

const env = {
  META_APP_ID: 'app-id',
  META_APP_SECRET: 'app-secret',
  META_CONFIG_ID: 'config-id',
  META_GRAPH_API_VERSION: 'v21.0',
} as Env;

describe('whatsapp coexistence helpers', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('exposes Embedded Signup config with coexistence featureType', () => {
    expect(coexistenceSignupConfig(env)).toEqual({
      appId: 'app-id',
      configId: 'config-id',
      featureType: 'whatsapp_business_app_onboarding',
      graphVersion: 'v21.0',
      sdkVersion: 'v21.0',
    });
  });

  it('exchanges the Embedded Signup code server-side without redirect_uri', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({ access_token: 'bisu-token', token_type: 'bearer' }),
    );
    const token = await exchangeEmbeddedSignupCode(env, 'exchangeable-code', fetchMock as typeof fetch);
    expect(token).toBe('bisu-token');
    const calledUrl = String(fetchMock.mock.calls[0]?.[0] ?? '');
    expect(calledUrl).toContain('/oauth/access_token');
    expect(calledUrl).toContain('client_id=app-id');
    expect(calledUrl).toContain('code=exchangeable-code');
    expect(calledUrl).not.toContain('redirect_uri');
  });

  it('resolves phone number from WABA and prefers is_on_biz_app', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({
        data: [
          {
            id: 'phone-cloud',
            display_phone_number: '+1 555 000 0001',
            verified_name: 'Cloud',
            is_on_biz_app: false,
            platform_type: 'CLOUD_API',
          },
          {
            id: 'phone-coexist',
            display_phone_number: '+1 555 000 0002',
            verified_name: 'Biz App',
            is_on_biz_app: true,
            platform_type: 'CLOUD_API',
          },
        ],
      }),
    );
    const resolved = await resolveCoexistencePhone(
      env,
      'bisu-token',
      { wabaId: 'waba-1' },
      fetchMock as typeof fetch,
    );
    expect(resolved.wabaId).toBe('waba-1');
    expect(resolved.phone.id).toBe('phone-coexist');
  });

  it('subscribes the WABA to app webhooks', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ success: true }));
    await subscribeWabaWebhooks(env, 'bisu-token', 'waba-1', fetchMock as typeof fetch);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://graph.facebook.com/v21.0/waba-1/subscribed_apps',
      expect.objectContaining({ method: 'POST' }),
    );
  });
});

describe('exchangeEmbeddedSignupCode redirect_uri retry', () => {
  it('retries with the page URL when Meta reports a redirect_uri mismatch', async () => {
    const env = { META_APP_ID: 'app', META_APP_SECRET: 'secret', META_CONFIG_ID: 'cfg' } as unknown as Env;
    const seen: Array<string | null> = [];
    const fetchMock = async (input: RequestInfo | URL) => {
      const redirect = new URL(String(input)).searchParams.get('redirect_uri');
      seen.push(redirect);
      if (redirect === 'https://crm.example/?tab=integrations') {
        return new Response(JSON.stringify({ access_token: 'tok' }), { status: 200 });
      }
      return new Response(
        JSON.stringify({ error: { message: 'Error validating verification code. Please make sure your redirect_uri is identical', code: 100 } }),
        { status: 400 },
      );
    };
    const token = await exchangeEmbeddedSignupCode(
      env,
      'code-123456',
      fetchMock as typeof fetch,
      'https://crm.example/?tab=integrations',
    );
    expect(token).toBe('tok');
    expect(seen).toEqual([null, 'https://crm.example/?tab=integrations']);
  });
});

describe('redirectUriCandidates', () => {
  it('tries the SDK dialog redirect_uri first', async () => {
    const { redirectUriCandidates } = await import('../src/modules/messaging/whatsapp-coexistence');
    const list = redirectUriCandidates('https://crm.example/?tab=x', 'https://staticxx.facebook.com/x/connect/xd_arbiter/?version=46#cb=f1');
    expect(list[0]).toBe('https://staticxx.facebook.com/x/connect/xd_arbiter/?version=46#cb=f1');
    expect(list[1]).toBeUndefined();
  });
});
