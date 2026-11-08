import { defineCloudflareConfig } from '@opennextjs/cloudflare';

// Default OpenNext Cloudflare config (no R2 incremental cache required for first deploy).
export default defineCloudflareConfig({});
