# Performance audit & changes (Nov 2026)

## Before → After (Lighthouse Performance, mobile lab)

| Surface | Score | LCP | TBT | CLS | Notes |
|---------|-------|-----|-----|-----|-------|
| Web `/ru` before | 82 | 3.2s | 270ms | 0 | TTFB lab ~2.6s |
| Web `/ru` after | 87 | 2.3s | 160ms | 0 | LCP/TBT↓; TTFB still tunnel-noisy |
| CRM `/` before | 64 | 11.3s | 400ms | 0 | login shell |
| CRM `/` after | 74 | 10.3s | 70ms | 0 | TBT 400→70ms; LCP still CSR |

CRM Lighthouse on the login shell is dominated by client JS; real gains are API payload size, polling, and board-summary (not fully visible in unauthenticated Lighthouse).

## P0 fixes shipped

- Web: removed `headers()` from root layout (was forcing dynamic SSR); `next/font` Manrope; `revalidate=60`; image AVIF/WebP; Cache-Control for static + public HTML.
- CRM API: kanban `take` 1200→500 + slim include; `GET /leads/board-summary` for dashboard; conversation list dropped unused `_count`.
- CRM UI: dashboard uses summary; optimistic kanban move; debounce search; softer polls; chats pageSize 40; `LeadDrawer` dynamic; API proxy `Cache-Control: private, no-store`.
- DB: indexes on `conversations(status, lastMessageAt)`, `conversations(leadId)`.

## Not cached (by design)

Authenticated `/api/*`, leads, chats, tokens — always `private, no-store`.
