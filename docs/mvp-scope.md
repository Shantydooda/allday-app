# allday — MVP Scope v1

**Internal · August 2026.** Companion to `docs/product-architecture.md` (the schema this is a slice of), the design-partner hit list, and the outreach framework. Purpose: define the smallest product that turns a design-partner "yes" into a live, retained co-builder — and produces the benchmark numbers nobody in the category has.

---

## 1. What the MVP is

> **The two identity APIs, a queryable customer table, revenue attributed by code, and one action: Invite.**

The demo storyline it must support, end to end:

1. Connect Shopify (or upload a CSV). We scan your customer base.
2. Here are your customers **ranked by reach** — with confidence shown, and what we *declined* to assert shown too.
3. This one — @serene.skincare, 3 orders, 8.2K followers — **already drove $1,840 with her code.**
4. Press **Invite**.

Step 3 is the sentence no competitor can say. Without it the MVP demos as "Clay for creators" — a list a brand exports to a spreadsheet and churns from. With it, the table is proof, not a list.

## 2. Why this scope (product × sales)

- **It ships the moat first.** The checkout install and the referral codes are the two things GRIN can't replicate by shipping a feature.
- **It answers the two existential unknowns** (§5) faster than any other scope.
- **It matches the design-partner offer already in market:** free during the build, sandbox read access to real order data, the right to measure against a baseline. The MVP is exactly the instrument that measurement requires.
- **It's the software continuation of the outreach artifact.** The hand-built artifact ("X people created about you in the last 90 days; Y of them get nothing for it") is the *outside* half, built from public sources. The MVP is the *inside* half — the customer list joined in. The pitch line "this is the half I can see from outside; your customer list is the half I cannot" resolves directly into the install.

## 3. The lane-timing problem (be honest about it internally)

The two APIs are the moat but they are **slow to accumulate**: checkout opt-in only sees *new* checkouts, and the referrals lane needs a 2–6 week share cycle before click data has signal. A design partner's day-one aha therefore comes from the third lane — **Non-API matching over the historical base** — which is also the lane that carries GRIN's platform risk.

Sequencing, per install:

| When | What produces value | Lane |
|---|---|---|
| Day 1 | Scan of historical customers → the ranked table | Non-API (conservative, threshold-gated, unasserted report shown) |
| Day 1 | Codes issued to the base (post-purchase email / thank-you page) | Referrals — starts the clock |
| Week 1+ | New checkouts start opting in | allday API — compounds forever |
| Week 3–6 | Click telemetry ranks *provably distributing* customers; code redemptions attribute revenue | Referrals — the proof layer |

So the MVP ships all three lanes, but their roles differ: **Non-API opens the door, the two APIs are why the door stays open.** The visible conservatism of the Non-API lane (numeric confidence, tenant-set threshold, "340 possible matches we did not assert") is itself a feature — it's the anti-GRIN posture, demoed.

## 4. In / Out

### In

| Piece | Scope note |
|---|---|
| Workspace + memberships | Admin & Operator roles; Admin owns sources, thresholds, billing-later |
| Shopify adapter + CSV import | One commerce adapter, done well; adapter interface generic |
| Checkout snippet + allday API | Versioned public contract; fails silent — never breaks a checkout |
| Referrals: codes, short links, click telemetry | Codes/links as first-class objects; UA platform inference; per-destination links |
| Non-API waterfall | Numeric confidence, workspace threshold, below-threshold report |
| Consent receipts | Immutable, scoped, per-record badge — in from day one, not retrofit |
| **The table** | One Person record, lifecycle stage, saved views, core score columns, cumulative match-rate headline (never the incremental "3 found") |
| **Attributed revenue column** | Code redemptions → deterministic attribution → "$ driven" per person + workspace total |
| **Invite** | Select people → invitation email (operator-sent or approved) → accepted/declined tracked → participation with default terms |
| Opt-in confirmation moment | Minimal: confirmation email + code/link landing page. Consent decays between checkout-yes and first contact |
| Metering counters | Activated creators, participations, attributed GMV per workspace — instrument now, price later |

### Out (explicitly, so nobody half-builds them)

- Agents as product surface (the scan/scoring jobs exist; the "agent" framing waits)
- Deals & Programs UI (Invite creates a bare participation; terms are defaults)
- Payout execution and commission math (attribution ledger only; brands pay manually)
- Likely-to-Post home queue (retention mechanic for v1.1 — the signals accumulate meanwhile)
- Creator portal beyond the confirmation/landing page
- Content object, seeding logistics, code-in-caption listener (listener is first in line *after* MVP — it's the smallest real engineering that upgrades Referrals joins to deterministic)
- Lookalikes, parse address, webhooks out

## 5. The numbers the MVP must produce

These are the point of the design-partner phase. No public benchmark exists for any of them; ours will be the first, and each is a marketing asset the day we can publish it.

1. **Checkout opt-in rate** — the brief's #1 "what has to be true." Reveal's whole value is a function of it.
2. **Active-sharer rate** — the referrals lane's economics rest on the modelled 3.3%; validate or correct it.
3. **Match rate on historical scan** — the headline demo metric (cumulative %, with the below-threshold count alongside).
4. **Revenue attributed per invited creator** — the retention number: what makes week-8 partners stay partners.

Instrument all four per workspace from the first install. The weekly design-partner call reviews them.

## 6. Success criteria for the phase

- **5 active co-builders** live at week 8 (hit-list goal; funnel math says ~90 targets at base rates — outreach volume, not product scope, is the lever).
- Every live workspace has ≥1 operator returning weekly without prompting (the anti-"export and churn" signal).
- The four §5 numbers exist with real variance across ≥3 verticals.
- ≥1 partner agrees to be the named case study for the opt-in rate.

## 7. Pricing posture

Free during the build (already the offer in market). Do not attempt to defend a $499/mo price on reveal-alone value — the scan is the cheap/free data-density move (FUB logic); the ceiling comes later from program volume, which the metering counters are already recording.

## 8. Build mapping

MVP = architecture doc §2 (tenancy) + §3 (person record) + §4 (identity layers) + §5 (consent) + §6.1–6.3 (snippet, Shopify adapter, referrals telemetry) + thin slice of §7 (code-redemption attribution only). Deferred sections keep their reserved slots; nothing here forecloses them.

**Order of build:** schema spine → Shopify adapter + CSV → Non-API scan + table (demo-able milestone #1) → codes + telemetry + attribution column (demo-able milestone #2) → checkout snippet (milestone #3, needs a live merchant) → invite flow + consent surfaces → design-partner onboarding #1.
