# allday — API Build Spec v1 (Shopify-checkout-led)

**Internal · August 2026 · contract + decisions level.** Specs the two identity APIs from Shant's core-flow diagram: `allday_API` (checkout opt-in) and `allday_referral_API` (codes/QR + attribution), both entering at Shopify checkout and landing in the records table. Companion to the architecture doc (§4–§6) and MVP scope. ⚖ marks calls needing a ruling.

---

## 0. The platform fact that shapes everything

Shopify's checkout is locked. What an app may touch, verified August 2026:

| Surface | Availability | Relevance |
|---|---|---|
| Checkout steps (info/shipping/payment) | **Shopify Plus only** | In-checkout opt-in is a Plus-only upgrade, not the default |
| **Thank-you + Order-status pages** | **All plans**, via checkout UI extensions | **This is where both prompts live** |
| Script tags / Additional Scripts | **Removed automatically 26 Aug 2026** — this month | A JS "snippet" pasted into checkout is a dead architecture |

Two consequences:

1. **allday ships as a Shopify app with checkout UI extensions, not a paste-in snippet.** "One snippet at checkout" survives as marketing language; the artifact is an app the merchant installs in one click — which is *better* for the moat (OAuth install beats copy-paste for stickiness) and removes the "needs the merchant's developer" activation tax for Shopify merchants.
2. **The timing is a gift.** Every non-Plus merchant's legacy thank-you-page scripts die this month; merchants are re-evaluating that surface *right now*. "Built extension-native, nothing to migrate" is a real opener.

The customer-facing prompt renders on the **Thank-you page** (order confirmed, dopamine moment, zero checkout risk — an extension error there can never block a purchase). Order-status page repeats it for the returning customer. Plus merchants can later move the opt-in pre-purchase.

## 1. Components

```
┌─ allday Shopify app ────────────────────────────────┐
│  OAuth install · webhooks · order backfill          │
│  Thank-you / Order-status UI extensions (both lanes)│
└──────────────┬──────────────────────────────────────┘
               │ signed calls / webhooks
┌──────────────▼──────────────────────────────────────┐
│  Core API  api.allday.am/v1   (versioned, public)   │
│  opt-ins · codes · consent · persons (read)         │
└──────┬──────────────────────────────────┬───────────┘
       │                                  │
┌──────▼───────────┐            ┌─────────▼───────────┐
│ allday.to        │            │ Records pipeline     │
│ short links, QR, │            │ events → persons →   │
│ click telemetry  │            │ the table            │
└──────────────────┘            └─────────────────────┘
```

The Core API is platform-agnostic by construction — the Shopify app is its first client, not its shape. When a Stripe/signup design partner arrives, they hit the same endpoints from their own surfaces. Nothing to rebuild, and the API contract never mentions Shopify.

## 2. The Shopify app

- **OAuth scopes:** `read_orders`, `read_customers`, `write_discounts` (code issuance), `read_products` (offer context later). Minimal set; every added scope is install friction.
- **Webhooks in:** `orders/create` (the attribution trigger), `orders/updated`, `app/uninstalled`, and the **mandatory compliance trio** — `customers/data_request`, `customers/redact`, `shop/redact`. The redact handlers are not optional paperwork: they're the GDPR posture made real, wired to the consent-receipt/deletion model from day one.
- **Backfill on install:** pull historical orders + customers into the event stream. **This is the piece missing from the flow diagram** — the diagram is prospective (new checkouts only), which means an empty table for weeks. Backfill fills the records table on day one and is what the Non-API scan, lookalike seeding, and outreach drafting all feed on. Same OAuth, no extra ask.
- **Idempotent + resumable ingestion:** Shopify retries webhooks; backfills get interrupted. Every event carries a dedupe key (`shop_id + resource_id + updated_at`).

## 3. `allday_API` — the opt-in lane

**Extension UX (thank-you page):** one card, two fields max — handle + platform picker, consent text visible, submit. Pre-filled with nothing. On any API failure the card renders empty (never an error state at checkout).

**Contract:**

```
POST /v1/opt-ins            (extension → core, workspace publishable key)
{
  order_ref, checkout_token,
  identities: [{platform, handle}],
  consent: { text_version, scopes: ["identity_use", ...] },
  context: { ua, ip }        // server-captured, for the receipt
}
→ 201 { opt_in_id, status: "pending_confirmation" }
```

Effects, in order: ConsentReceipt written (immutable, scoped, evidence-carrying) → IdentityLink created `method: checkout_optin, status: pending` → **confirmation email** sent (wireframe 1f: "You opted in at checkout — confirm to get your code") → on confirm, link becomes `asserted`, code issued, second receipt appends.

- Double-confirm is deliberate: it filters typo'd handles, proves ownership-adjacent intent, and produces the strongest possible receipt. ⚖ **Open:** count opt-in rate on submit or on confirm? (Recommend: report both; the confirm rate is the honest headline.)
- Idempotency: `checkout_token` — double-submits and page refreshes collapse to one opt-in.

## 4. `allday_referral_API` — the earned lane

**Extension UX (thank-you page):** every customer sees their code + QR + share buttons. No ask, pure gift — this renders for 100% of checkouts regardless of opt-in.

**Contracts:**

```
POST /v1/codes               issue code for a person/order
→ { code: "SERENE10", short_links: {instagram, whatsapp, generic},
    qr_url, discount_id }

GET  allday.to/s/:slug       redirect service
  → logs {slug, ts, ua, referer?} → 302 to store URL
    (destination auto-applies the discount code)

POST /v1/redemptions         internal, fed by orders/create webhook
  → AttributionRecord {order, person, mechanism: code_redemption}
```

- **Codes are Shopify discount codes**, created via Admin API with an allday tag. Redemption then arrives *deterministically* in the `orders/create` webhook's discount applications — no pixel, no cookie, no consent ambiguity. This is why the lane is audit-grade.
- **Per-destination short links** (referrals spec §3.1): the share sheet renders distinct links per channel; the chosen destination is a declared signal. Click telemetry captures UA for platform inference (Instagram in-app browser vs TikTok webview).
- Link clicks are *signal*; code redemptions are *attribution*. Links never attribute on their own in v1 — codes lead, links follow.
- QR: server-generated asset encoding the short link (packaging-insert use later; free now).

## 5. Both prompts on one page — the ordering decision

The diagram shows both lanes prompting at checkout. On one thank-you card, order matters, and the referrals spec's psychology decides it:

> **Code first (the gift), handle-ask second (the cost).**

"Here's your code — earn on every sale" renders for everyone; "connect your socials" sits under it as the secondary action. Leading with the ask would depress the gift's acceptance; leading with the gift gives the ask a reciprocity frame. ⚖ **Open:** whether to A/B the inverse ordering with one design partner to measure the opt-in delta — cheap experiment, first-in-category data either way.

## 6. Cross-cutting

- **Auth:** workspace **publishable key** in extensions/links (can only create opt-ins and log clicks), **secret key** for server-to-server, HMAC verification on all Shopify webhooks. Nothing readable with the publishable key.
- **Versioning:** `/v1` in the path from the first deploy; additive changes only within a version. The extension bundle pins its API version.
- **Failure doctrine:** the Core API being down must be invisible at checkout — extensions render nothing, telemetry drops silently, webhooks retry. One broken checkout kills the install motion; nothing in this system is allowed to cause one.
- **Rate/PII posture:** telemetry endpoints are unauthenticated-but-keyed → aggressive rate limiting + slug entropy; handles and emails encrypted at rest; EU residency question (architecture §12.4) applies to this data first.

## 7. The records table & the diagram's right side

The diagram's convergence is correct and is the product thesis: both lanes land in **one records table** — opt-in customers arrive with enriched profiles, referral customers arrive with attributed codes, and (via backfill) the historical base arrives scored. The right-side consumers — **find/enrich lookalikes, draft outreaches** — read from the table; they don't need their own pipelines.

⚖ **Scope note:** lookalikes were out of MVP in the scope doc; the diagram includes them. Recommend holding the line for the build: lookalike *seeding data* (behaviorally-defined segments) falls out of the table for free, but the modeling/sync loop is a feature. Draft-outreach fits the existing Invite action (operator sends). If the diagram represents a scope change, the MVP doc gets a v1.1 — say the word.

## 8. Build order & rough weight

| # | Piece | Weight |
|---|---|---|
| 1 | Core API skeleton: auth, /v1, events, persons | S |
| 2 | Shopify app: OAuth, webhooks (incl. compliance trio), **backfill** | M — the platform-review cycle is the long pole, start it first |
| 3 | Referral lane: code issuance, allday.to, telemetry, redemption→attribution | M |
| 4 | Opt-in lane: thank-you extension, /opt-ins, consent receipts, confirmation email | M |
| 5 | Records table UI on top | (already wireframed) |

Shopify **app-store review** takes weeks and gates everything customer-facing — submit a walking skeleton early, iterate behind it. Design partners can run unlisted/custom-app installs before public listing.

## 9. Open decisions recap

1. Opt-in metric: submit vs confirm (report both — §3)
2. Gift-first ordering A/B with a design partner (§5)
3. Lookalikes in or out of MVP (§7 — recommend out; seeds in)
4. EU data residency for telemetry + PII (inherited from architecture §12.4)
5. Plus-only in-checkout opt-in: build now or after first Plus design partner (recommend: after)
