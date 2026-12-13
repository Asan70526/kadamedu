import {
  buildInstagramOAuthUrl,
  buildTokenExchangeUrl,
  createSignedOAuthState,
  getLegacyScopes,
  parseAndVerifyOAuthState,
  selectInstagramAsset,
} from './instagram-oauth.util';

describe('instagram-oauth.util', () => {
  const secret = 'test-oauth-signing-secret-32b';

  describe('buildInstagramOAuthUrl', () => {
    it('builds Unified Login URL with config_id and without scope', () => {
      const url = new URL(
        buildInstagramOAuthUrl({
          appId: '1869007384451309',
          configId: '1189469127331376',
          redirectUri:
            'https://limitations-cemetery-rock-determination.trycloudflare.com/api/v1/messaging/instagram/callback',
          state: 'signed.state',
          mode: 'unified',
        }),
      );

      expect(url.origin + url.pathname).toBe('https://www.facebook.com/dialog/oauth');
      expect(url.searchParams.get('client_id')).toBe('1869007384451309');
      expect(url.searchParams.get('config_id')).toBe('1189469127331376');
      expect(url.searchParams.get('response_type')).toBe('code');
      expect(url.searchParams.get('override_default_response_type')).toBe('true');
      expect(url.searchParams.get('display')).toBe('popup');
      expect(url.searchParams.get('prompt')).toBe('login');
      expect(url.searchParams.get('state')).toBe('signed.state');
      expect(url.searchParams.get('scope')).toBeNull();
      expect(url.searchParams.get('redirect_uri')).toBe(
        'https://limitations-cemetery-rock-determination.trycloudflare.com/api/v1/messaging/instagram/callback',
      );
    });

    it('builds legacy URL with scope and without config_id', () => {
      const url = new URL(
        buildInstagramOAuthUrl({
          appId: '1869007384451309',
          redirectUri: 'https://api.kadamedu.site/api/v1/messaging/instagram/callback',
          state: 'legacy.state',
          mode: 'legacy',
          scopes: getLegacyScopes(),
        }),
      );

      expect(url.pathname).toContain('/dialog/oauth');
      expect(url.searchParams.get('config_id')).toBeNull();
      expect(url.searchParams.get('scope')).toContain('instagram_basic');
      expect(url.searchParams.get('override_default_response_type')).toBeNull();
    });

    it('rejects unified mode without config_id', () => {
      expect(() =>
        buildInstagramOAuthUrl({
          appId: '1',
          redirectUri: 'https://example.com/callback',
          state: 'x',
          mode: 'unified',
        }),
      ).toThrow(/META_CONFIG_ID/);
    });
  });

  describe('OAuth state', () => {
    it('signs and verifies state bound to CRM user and branch', () => {
      const { state, nonce } = createSignedOAuthState(
        'user_123',
        'unified',
        secret,
        undefined,
        'branch_1',
      );
      const parsed = parseAndVerifyOAuthState(state, secret);
      expect(parsed.userId).toBe('user_123');
      expect(parsed.branchId).toBe('branch_1');
      expect(parsed.mode).toBe('unified');
      expect(parsed.nonce).toBe(nonce);
      expect(parsed.exp).toBeGreaterThan(Date.now());
    });

    it('rejects missing, tampered and expired state', () => {
      expect(() => parseAndVerifyOAuthState(undefined, secret)).toThrow('missing_state');

      const { state } = createSignedOAuthState('user_123', 'unified', secret);
      expect(() => parseAndVerifyOAuthState(`${state}x`, secret)).toThrow('invalid_state_signature');

      const { state: fresh } = createSignedOAuthState('user_123', 'unified', secret, 1);
      expect(() => parseAndVerifyOAuthState(fresh, secret, Date.now() + 5_000)).toThrow(
        'expired_state',
      );
    });
  });

  describe('token exchange URL', () => {
    const redirectUri =
      'https://limitations-cemetery-rock-determination.trycloudflare.com/api/v1/messaging/instagram/callback';

    it('Unified redirect-based exchange includes matching redirect_uri', () => {
      const url = new URL(
        buildTokenExchangeUrl({
          appId: '1869007384451309',
          appSecret: 'secret',
          code: 'AUTH_CODE',
          mode: 'unified',
          redirectUri,
        }),
      );
      expect(url.pathname).toBe('/v21.0/oauth/access_token');
      expect(url.searchParams.get('client_id')).toBe('1869007384451309');
      expect(url.searchParams.get('client_secret')).toBe('secret');
      expect(url.searchParams.get('code')).toBe('AUTH_CODE');
      expect(url.searchParams.get('redirect_uri')).toBe(redirectUri);
    });

    it('legacy exchange includes matching redirect_uri', () => {
      const url = new URL(
        buildTokenExchangeUrl({
          appId: '1869007384451309',
          appSecret: 'secret',
          code: 'AUTH_CODE',
          mode: 'legacy',
          redirectUri,
        }),
      );
      expect(url.searchParams.get('redirect_uri')).toBe(redirectUri);
    });

    it('rejects exchange without redirect_uri', () => {
      expect(() =>
        buildTokenExchangeUrl({
          appId: '1869007384451309',
          appSecret: 'secret',
          code: 'AUTH_CODE',
          mode: 'unified',
        }),
      ).toThrow(/redirect_uri/);
    });
  });

  describe('selectInstagramAsset', () => {
    const pages = [
      { id: 'page1', name: 'No IG', access_token: 't1' },
      {
        id: 'page2',
        name: 'School',
        access_token: 't2',
        instagram_business_account: { id: 'ig2', username: 'kadamedu', name: 'Kada' },
      },
      {
        id: 'page3',
        name: 'Other',
        access_token: 't3',
        instagram_business_account: { id: 'ig3', username: 'other' },
      },
    ];

    it('skips pages without Instagram Business Account', () => {
      const asset = selectInstagramAsset(pages);
      expect(asset?.igUserId).toBe('ig2');
      expect(asset?.pageAccessToken).toBe('t2');
      expect(asset?.igUsername).toBe('kadamedu');
    });

    it('prefers previously linked IG user when present', () => {
      const asset = selectInstagramAsset(pages, 'ig3');
      expect(asset?.igUserId).toBe('ig3');
      expect(asset?.pageId).toBe('page3');
    });

    it('returns null when no IG-linked pages exist', () => {
      expect(selectInstagramAsset([{ id: 'p', access_token: 't' }])).toBeNull();
    });
  });
});
