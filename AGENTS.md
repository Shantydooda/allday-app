# allday — Shopify app

## What this is

allday turns a merchant's customer base into an identified creator/referrer network.
Two identity lanes, both landing in **one records table**:

- **allday Referrals (earned lane)**: every customer gets a personal discount code on the
  thank-you page. The code IS the person — redemptions arrive deterministically via orders
  webhooks (no pixel, no cookie). Sharing behavior reveals who has real distribution.
- **allday API (declared lane)**: under the gift, a "connect your socials" ask — platform +
  handle, visible consent text, immutable consent receipt.

The Shopify app is the first client of a platform-agnostic core (the API contract never
mentions Shopify). Full specs live in the "GTM Allday" Claude project docs
(`allday-api-build-spec.md`, `allday-product-architecture.md`, `allday-referrals-spec.md`).

## Non-negotiable doctrines

1. **Failure doctrine**: nothing in this system may ever disturb a checkout. The thank-you
   extension renders NOTHING on any error; webhook handlers log and return 200 on poison
   payloads; proxy endpoints return empty 200s on failure. One broken checkout kills the
   install motion.
2. **Events are append-only**, raw payload preserved, deduped by
   `shop:resourceType:resourceId:updated_at` (redemptions: `order:code`, no timestamp).
   Shopify retries webhooks; backfills race webhooks — dedupe keys make all ingestion
   idempotent. Redaction is the only sanctioned mutation of the stream.
3. **ConsentReceipts are immutable** — insert-only, never update or delete (shop/redact
   excepted). Every consent-relevant action writes one, with evidence.
4. **GDPR is architecture, not paperwork**: customers/redact nulls person PII, scrubs their
   event payloads, deletes IdentityLinks AND name-derived ReferralCodes. Redacted persons
   never get PII re-populated by later ingestion.
5. **Person upserts never downgrade**: known fields are never overwritten with null;
   order-derived stats never undercut customer-record lifetime stats (orders API only
   exposes 60 days under `read_orders`).

## State (as of 4 Aug 2026)

- `31ca39b` **walking skeleton — VERIFIED** on dev store: Postgres (Neon) via Prisma,
  core tables, orders webhooks + GDPR trio, install backfill, `/health` counts.
- `90e1b7f` **referral + opt-in lanes — built, first run pending**: ReferralCode +
  IdentityLink tables, merchant settings page, discount-code issuance, app-proxy endpoints,
  thank-you checkout UI extension, redemption attribution.
- Deliberately stubbed: confirmation email (opt-ins stay `pending_confirmation`),
  allday.to short links/QR/click telemetry, code-in-caption listener, records table UI.
- `/health` is deliberately unauthenticated during the skeleton phase — lock down before
  app review.

## Map

```
app/models/ingest.server.ts      THE ingestion path (webhooks, backfill, thank-you all
                                 flow through ingestOrder/ingestCustomer) + person upserts
app/models/compliance.server.ts  GDPR trio handlers
app/models/optin.server.ts       IdentityLink + ConsentReceipt writes, handle validation
app/services/backfill.server.ts  install backfill (customers then orders, paged, resumable)
app/services/referral.server.ts  code issuance (Shopify discounts) + redemption matching
app/services/thankyou.server.ts  order→person resolution + proxy access guards
app/routes/webhooks.orders.tsx   orders/create|updated
app/routes/webhooks.compliance.tsx  customers/data_request|redact, shop/redact
app/routes/proxy.*.tsx           app-proxy API for the extension (/apps/allday/* → /proxy/*)
app/routes/app._index.tsx        dashboard (counts, run-backfill)
app/routes/app.settings.tsx      merchant referral settings
app/routes/health.tsx            row counts as JSON
extensions/allday-thank-you/     thank-you page card (gift first, socials ask second)
prisma/schema.prisma             Session, Workspace, Person, Event, ConsentReceipt,
                                 ReferralCode, IdentityLink
```

## Working on this repo

- `.env` holds `DATABASE_URL` (Neon Postgres, pooled). NEVER commit it or paste it into
  code, docs, or commit messages.
- Migrations are committed SQL applied with `npm run setup` (`prisma migrate deploy`).
  If you change `schema.prisma`, generate the migration with
  `npx prisma migrate dev --name <name>` (never edit applied migrations).
- `npm run dev` = `shopify app dev` (tunnel, auto-updated URLs, embedded preview).
  Dev store: `allday-gsyer9l2.myshopify.com`; Partner org "allday";
  app client_id `d7dc493346d20dfb07923af1897718de` — keep `shopify.app.toml` linked to it.
- The thank-you extension must be placed once per store: admin → Settings → Checkout →
  Customize → Thank-you page → add the `allday-thank-you` app block.
- Extension ↔ backend calls go through the **app proxy** (`https://{shop}/apps/allday/…`),
  POSTed as `text/plain` JSON (CORS simple request, no preflight). Auth = proxy signature
  + order-age (<24h) + `logged_in_customer_id` match. Don't switch this to bare fetch with
  hardcoded URLs — tunnel URLs rotate.
- Use the [Shopify AI Toolkit](https://shopify.dev/docs/apps/build/ai-toolkit) for
  Shopify API/platform work; don't add tooling to this repo.

## Gotchas already paid for (don't rediscover)

- `orders/*` webhook subscriptions require the **Protected Customer Data** declaration —
  the form only exists in the classic Partner Dashboard (NOT the new Dev Dashboard).
  Dev stores: granted instantly on save. **Never set a distribution method to work around
  PCD** — "Custom" is irreversible and kills the App Store path.
- toml webhooks `api_version = "2026-10"` vs code `ApiVersion.January25` — a known,
  so-far-harmless mismatch; align both when touching versions, don't "fix" one casually.
- `expiringOfflineAccessTokens` is enabled: if the thank-you card stops working ~24h after
  install, suspect the app-proxy session not refreshing — check this first.
- Discount code collisions surface as userError code `DUPLICATE` (not `TAKEN`).
- Percentage discounts take a **fraction** (10% → 0.1) in `discountCodeBasicCreate`.
- Backfill only sees 60 days of orders under `read_orders`; lifetime stats come from the
  customer record — that's why stats never downgrade (doctrine 5).

## Verification bar

Every change round so far has gone through an adversarial review pass before commit
(9 real defects caught across two rounds — double-counting, enumeration holes, GDPR gaps,
strict-TS breaks). Keep that bar: before committing non-trivial changes, re-read the
doctrines above against the diff, and prefer a second review pass over trusting one look.
Acceptance tests are end-to-end on the dev store: order placed → data lands → counts move.

## Roadmap (build spec §8)

Confirmation email provider (flips opt-ins to `asserted`) → allday.to short links + QR +
click telemetry (UA platform inference) → records table UI → lock down `/health` →
`shopify app deploy` release + **start app-store review early** (it's the long pole;
Level-2 PCD questionnaire happens there).
