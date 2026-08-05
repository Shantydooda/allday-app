# allday-app — build context (read this first)

This repo is the **allday Shopify app**: the customer-facing half of allday
("your customers are your best creators"). Full product context lives in this folder:

| Doc | What it holds |
|---|---|
| `docs/product-brief.md` | What allday is, the three identity paths, competitive position |
| `docs/mvp-scope.md` | Exactly what's in and out of the MVP — do not build the out-list |
| `docs/api-build-spec.md` | The two API contracts, Shopify surfaces, build order |
| `docs/product-architecture.md` | Data model: workspaces, persons, identity, consent, events, attribution |

## What this app is

A Shopify app (Remix + TypeScript, official CLI template) that:

1. **Ingests** — OAuth install, `orders/create` webhooks, and a historical backfill of
   orders + customers into an append-only `events` table, projected onto `persons`.
2. **Captures opt-in** (allday API) — a thank-you-page checkout UI extension where
   customers connect a social handle. Writes an immutable, scoped `consent_receipt`.
3. **Runs the referral lane** (allday Referrals API) — per-customer discount codes
   (native Shopify discounts), short links, QR; redemptions arrive deterministically
   via the order webhook and become attribution records.

Current milestone: **the walking skeleton** — Postgres (Neon) + core tables
(`workspaces`, `persons`, `events`, `consent_receipts`), webhooks incl. the GDPR
compliance trio (`customers/data_request`, `customers/redact`, `shop/redact`),
install-time backfill, and a `/health` route showing row counts.
Acceptance test: place a fake order on the dev store → it arrives via webhook →
the person is visible at `/health`.

## Non-negotiable rules (from the architecture doc)

- **Never break a checkout.** Extensions render nothing on any error; telemetry drops
  silently; webhooks retry. No exception.
- **One person, one record.** Lifecycle stage is a field with timestamped history —
  never separate tables for customer/creator/partner.
- **Consent receipts are immutable and scoped.** Revocation appends a new fact;
  nothing is ever edited or deleted in that table.
- **Never assert an identity below the workspace confidence threshold.** Below-threshold
  matches are stored, queryable, and visibly *not* asserted.
- **Codes lead, links follow.** Attribution comes from code redemptions (deterministic,
  in the order webhook) — never from probabilistic inference.
- **Every event is idempotent.** Dedupe key: `shop_id + resource_id + updated_at`.
  Shopify retries webhooks; backfills get interrupted.
- **Actors on everything.** Ledger writes record who acted: user, agent, or system.
- **Secrets never enter git.** `DATABASE_URL` and keys live in `.env` (gitignored).
- **Public API is versioned `/v1` from the first deploy.** Additive changes only.

## Out of scope for MVP (do not build, even if tempting)

Agents as product surface · Deals/Programs UI · payout execution & commission math ·
Likely-to-Post queue · creator portal beyond the code landing page · content library ·
seeding logistics · lookalike modeling · parse address. See `docs/mvp-scope.md` §4.
