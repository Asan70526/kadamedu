/** Generated/hand-maintained Env for kadamedu-api-v2 (Phase 2a). */
interface Hyperdrive {
  connectionString: string;
}

interface Env {
  ENVIRONMENT: string;
  CORS_ORIGINS: string;
  API_V2_PUBLIC_URL: string;
  WEB_PUBLIC_URL: string;
  CRM_PUBLIC_URL: string;
  /** Present after Hyperdrive is configured. */
  HYPERDRIVE?: Hyperdrive;
  /** Local/dev only — from `.dev.vars`, never production secret store. */
  LOCAL_DATABASE_URL?: string;
  /** Optional Worker-oriented pooler URL (transaction mode). */
  LOCAL_DATABASE_URL_WORKER?: string;
  /** e.g. https://xxxx.supabase.co */
  SUPABASE_URL?: string;
  /** e.g. https://xxxx.supabase.co/auth/v1/.well-known/jwks.json */
  SUPABASE_JWKS_URL?: string;
  /** Override issuer; default `${SUPABASE_URL}/auth/v1` */
  SUPABASE_ISS?: string;
  /** Default: authenticated */
  SUPABASE_JWT_AUD?: string;
  /** Supabase publishable key used only for Auth REST requests (never a service-role key). */
  SUPABASE_PUBLISHABLE_KEY?: string;
  /** Used exclusively by ADMIN-only user provisioning and explicit account linking. */
  SUPABASE_SECRET_KEY?: string;
  /** AI provider configuration and key-encryption secrets. */
  AI_API_KEY?: string;
  AI_BASE_URL?: string;
  AI_MODEL?: string;
  AI_ENABLED?: string;
  AI_TIMEOUT_MS?: string;
  /** Reasoning effort for live chat replies: none | low | medium. Default low. */
  AI_REASONING_EFFORT?: string;
  ENCRYPTION_KEY?: string;
  JWT_ACCESS_SECRET?: string;
  /** Optional Turnstile secret for public leads */
  TURNSTILE_SECRET_KEY?: string;
  /** WhatsApp Cloud API access token (Worker secret; never put in vars). */
  WHATSAPP_CLOUD_ACCESS_TOKEN?: string;
  /** WhatsApp Cloud API phone-number ID (Worker secret/config). */
  WHATSAPP_PHONE_NUMBER_ID?: string;
  /** WhatsApp Business Account ID (WABA). */
  WHATSAPP_BUSINESS_ACCOUNT_ID?: string;
  /** Meta app / Embedded Signup configuration (Worker secrets). */
  META_APP_ID?: string;
  META_APP_SECRET?: string;
  META_CONFIG_ID?: string;
  META_REDIRECT_URI?: string;
  META_WEBHOOK_VERIFY_TOKEN?: string;
  /** Optional AES key for channel credentials; falls back to SUPABASE_SECRET_KEY / META_APP_SECRET. */
  CREDENTIALS_ENCRYPTION_KEY?: string;
  /** Non-secret Graph API version, e.g. v21.0. */
  META_GRAPH_API_VERSION?: string;
  /** Telegram Bot API and webhook credentials (Worker secrets). */
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  /** Shared key of the office WhatsApp bridge (wa-bridge, Baileys). Worker secret. */
  WA_BRIDGE_SECRET?: string;
  /** Instagram bridge on the office PC (apps/ig-bridge); falls back to WA_BRIDGE_SECRET. */
  IG_BRIDGE_SECRET?: string;
  /** Optional non-secret Bot API identity used for the channel row. */
  TELEGRAM_BOT_ID?: string;
  TELEGRAM_BOT_USERNAME?: string;
  /** Durable queue producers. */
  MESSAGE_SEND_QUEUE?: { send(body: unknown): Promise<unknown> };
  MESSAGE_WEBHOOK_QUEUE?: { send(body: unknown): Promise<unknown> };
  /** Bind to a provisioned R2 bucket using this exact binding name. */
  UPLOADS_BUCKET?: R2Bucket;
  MAX_UPLOAD_MB?: string;
  REALTIME?: DurableObjectNamespace;
}
