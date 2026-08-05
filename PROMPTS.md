# allday-app — Claude Code terminal playbook

Run `claude` inside `~/allday-app`. The product context auto-loads via CLAUDE.md.
Work one phase at a time — each prompt below maps to the Asana tasks with the same
prefix. Commit at every green checkpoint. Never paste DATABASE_URL into a prompt
that gets committed; it lives in `.env` only.

---

## Phase 1 — SKELETON (Asana: SKELETON · 1–5)

> Read docs/CONTEXT.md and docs/product-architecture.md §3–§6. Build the walking
> skeleton: (1) swap Prisma from SQLite to Postgres — I'll put DATABASE_URL in .env;
> (2) add migrations for workspaces, persons (lifecycle_stage + timestamped
> stage_history), events (append-only, raw payload, dedupe key
> shop_id+resource_id+updated_at), consent_receipts (immutable);
> (3) webhook handlers for orders/create and orders/updated plus the GDPR compliance
> trio (customers/data_request, customers/redact, shop/redact) — HMAC-verified,
> idempotent, real handlers not stubs; (4) an install-time backfill job that pages
> historical orders and customers into events and upserts persons — resumable and
> deduped; (5) a /health route showing row counts per table.
> Acceptance: after `npm run dev` and a fake order on the dev store, the order
> arrives via webhook and the person shows at /health, and backfill imports the
> store's pre-existing customers. Do not touch checkout, extensions, or UI yet.

Checkpoint: fake order → person at /health. Commit, push, tick Asana.

## Phase 2 — REFERRAL LANE (Asana: REFERRAL LANE · 1–3)

> Read docs/api-build-spec.md §4. Build the referral lane: (1) POST /v1/codes —
> issue a per-person Shopify discount code via the Admin API (write_discounts),
> tagged "allday"; codes are first-class rows (owner, campaign, expiry, collision
> handling, reissuance); (2) a redirect route GET /s/:slug that logs
> {slug, ts, ua, referer}, infers platform from UA, and 302s to the store URL with
> the code auto-applied; per-destination slugs (instagram/whatsapp/generic);
> (3) redemption → attribution: parse discount applications in the orders/create
> webhook and write AttributionRecord {order, person, mechanism: code_redemption}
> with new-vs-returning and self-purchase flags. Deterministic only — no cookies,
> no probabilistic matching.

Checkpoint: issue code → click link → place order with code → attribution row exists.

## Phase 3 — OPT-IN LANE (Asana: OPT-IN LANE · 1–2)

> Read docs/api-build-spec.md §3 and §5. Build the opt-in lane: (1) a thank-you-page
> checkout UI extension — ONE card: referral code + share links first (the gift,
> renders for every order), social-handle opt-in second (platform picker + handle,
> consent text visible). Any API failure renders nothing — the extension must never
> error visibly or block anything; (2) POST /v1/opt-ins — idempotent on
> checkout_token, writes an immutable scoped consent_receipt and a pending
> IdentityLink; (3) confirmation email — on confirm the link becomes asserted, the
> code is issued, and a second receipt is appended. Instrument opt-in rate at both
> submit and confirm.

Checkpoint: fake checkout → card renders → opt in → confirm email → asserted link
+ two consent receipts on the person.

## Phase 4 — TABLE + INVITE (Asana: TABLE · 1–3)

> Read docs/mvp-scope.md and the wireframe notes in docs/CONTEXT.md. Build the
> operator UI with Polaris inside the embedded app: (1) People — an IndexTable over
> ALL persons (matched is a filter, not the table's scope): person, reach,
> confidence, orders, $ driven, stage; cumulative match-rate headline; banner for
> below-threshold count ("never auto-asserted"); metering panel with the four
> benchmark numbers; (2) Invite — select rows → operator-sent email to the person's
> EMAIL (never a DM), accepted/pending/declined tracked, participation with default
> terms on accept; (3) Below-threshold review — admin-set numeric threshold,
> operator confirm recorded as operator_confirmed with actor, visibly distinct from
> checkout opt-ins.

Checkpoint: the four-step demo runs end to end — connect → scan/backfill → table
→ invite, with "$ driven" populated from Phase 2 data.

## Phase 5 — SHIP + GTM (Asana: SHIP · 1, GTM · 1–2)

> Prepare the app for unlisted Shopify review: verify the compliance webhooks
> against Shopify's checklist, add the privacy policy URL, production deploy config,
> and walk me through the submission. Then produce the per-workspace metrics
> report: checkout opt-in (submit + confirm), active-sharer rate, historical match
> rate, revenue per invited creator.

---

## Standing rules for every session (also in CLAUDE.md)

- Never break a checkout. Fail-silent surfaces, retrying webhooks.
- One person, one record. Stage is a field with history, never a table split.
- Consent receipts are immutable; revocation appends.
- Below-threshold identities are stored and shown, never asserted.
- Codes lead, links follow; attribution is deterministic only.
- Everything idempotent; secrets only in .env; public API versioned /v1.
