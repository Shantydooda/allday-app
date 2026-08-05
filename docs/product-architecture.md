# allday — Product Architecture v1

**Internal · August 2026 · decisions-with-rationale.** Built from the product brief (Aug 2026 PDF), the prototype teardown, the referrals spec, and the FUB/GRIN research. Open decisions that need a founder ruling are marked **⚖ OPEN** and collected in §12.

**The rule this doc follows:** every architectural choice is weighed against the moat — the consented purchase × social join, captured at the merchant's own surfaces. Anything that doesn't protect or accelerate that join is built the boring, replaceable way.

---

## 1. Principles

1. **One person, one record.** A human never moves between tables; they move through lifecycle stages. All history appends to one ledger.
2. **Consent is data, not policy.** Every identity claim carries a receipt: what was agreed, when, on which surface, with what scope. Exportable, auditable, per-record. This is the direct answer to what killed GRIN's version of this product.
3. **Never assert what you can't prove.** Confidence is numeric, thresholds are tenant-set, and what we *declined* to assert is a first-class report.
4. **Ingest anything, from anyone, in any shape.** Sources, webhooks, a parse address, CSVs. Own the point of origin; be promiscuous about inputs (the FUB lesson).
5. **Deterministic before probabilistic.** Codes redeemed at checkout beat cookie-dependent links beat inference. The attribution chain finance audits must bottom out in something deterministic.
6. **Actors on everything.** Users, agents, and system processes all write to the same ledger with an identity. The "always on" story is only sellable if it's auditable.
7. **Boring infrastructure.** The differentiation is the data model and the consent capture, not the stack. One database, one monolith, one queue, until scale forces otherwise.

---

## 2. Tenancy & access model

### 2.1 Entities

- **Workspace** — the tenant. One workspace = one brand. Owns all commercial data: person records, orders, deals, payouts, sources, settings. Every tenant-scoped row carries `workspace_id`.
- **User** — a human who logs in (Alex Rivera). Global entity; belongs to workspaces through **Memberships**. A user can belong to multiple workspaces (agencies and multi-brand operators will demand this — cheap now, painful later).
- **Membership** — `user × workspace × role`, plus per-user state (notification prefs, saved views).

### 2.2 Roles

Two roles at launch, one reserved:

| Role | Can do |
|---|---|
| **Admin** (≥1 per workspace) | Everything Operators can, plus: billing, member management, source connections, **identity confidence thresholds**, consent/scan configuration, data export & deletion |
| **Operator** | Work records: outreach, deals, tasks, notes, approve agent drafts, run scans |
| *(reserved: Finance/read-only)* | View attribution, payouts, exports — no record mutation. Don't build it yet; don't make it impossible. |

Rationale for the placement of thresholds and consent settings under Admin: the confidence threshold is a **legal posture**, not a preference. The person accountable for the workspace decides how conservative the identity waterfall is.

### 2.3 Isolation

- Postgres **row-level security** on `workspace_id` for every tenant-scoped table. RLS is defense-in-depth under the application check, not a substitute for it.
- The deliberate, designed exception to isolation is the global identity layer (§4). Nothing else crosses tenants. No cross-tenant queries in application code outside the identity module.

### 2.4 Actors

`actor = user(membership) | agent(agent_run) | system(job)`. Every write to the activity ledger, every outbound message, every payout calculation records its actor. This gives you: the audit trail, per-user attribution of work ("A sent that outreach"), and the demo-able version of the always-on narrative (the 2:14 / 3:40 / 5:02 timeline in the brief *is* a ledger query filtered to agent actors).

---

## 3. The person record

The single most load-bearing entity. One workspace-scoped **Person** per human the brand relates to.

```
Person (workspace-scoped)
├── identity: emails[], phones[], names[], addresses[]
├── lifecycle_stage: customer → revealed → invited → negotiating
│                    → active_partner → dormant  (+ prospect, for
│                    externally-sourced creators who never bought)
├── stage_history: [(stage, at, actor)]        ← REQUIRED, see below
├── commerce: orders/conversion events (via events)
├── creator: identity_links[] → global CreatorIdentity (§4)
├── scores: audience, engagement, authenticity, has_distribution,
│           reliability (computed, versioned)
├── consent_receipts[] (§5)
└── ledger: activity events (orders, emails, notes, tasks, deals,
            payouts, agent actions) — append-only, actor-stamped
```

Decisions:

- **Stage is an attribute; views are filters.** "Customers", "Creators", "Active partners" in the nav are saved views over one table. This fixes teardown §3.3 at the schema layer.
- **`stage_history` with timestamps is mandatory, not optional.** The LTV-before/after number — the one metric only allday can produce — is *defined* as a query over stage transition timestamps × order history. If transitions aren't timestamped events, the headline metric doesn't exist. This is the clearest example in the product of a marketing claim that is really a schema requirement.
- **Prospect is a stage, not a table.** Externally-sourced creators enter as `prospect` with no order history. Same record shape; the customer-sourced vs cold-sourced attribution cut (teardown §3.4) is then just `GROUP BY (first_stage == customer)`.
- **Scores are computed columns with provenance** (inputs, model/method version, computed_at) — never opaque numbers. Reliability in particular is computed from allday's own delivery history, not enriched from a vendor.
- **Merging is a first-class operation.** Ingestion from many sources guarantees duplicates. Person merge must preserve both ledgers, both consent sets, and record the merge itself as a ledger event. Design the merge before the dedup problem arrives, because un-merging is the operation everyone regrets not designing.

---

## 4. Identity: two layers, and the one deliberate tenancy leak

The schema separates **who the brand knows** (workspace-scoped Person) from **who exists on social platforms** (global CreatorIdentity), joined by an evidence-carrying link:

```
CreatorIdentity (GLOBAL, no workspace_id)
  platform + handle + platform_user_id, verification state,
  public metrics snapshots

IdentityLink (workspace-scoped)
  person_id → creator_identity_id
  method:   checkout_optin | code_in_caption | click_pattern |
            claimed_at_payout | inferred_waterfall
  confidence: numeric 0–100
  status:   asserted | below_threshold | rejected
  consent_receipt_id (nullable — inferred links have none, and
                      that absence is visible)
  evidence: {} (UA data, caption match, corroborating signals)
```

Why two layers instead of a handle column on Person:

1. **The cross-brand graph is the endgame** (teardown §4.10). Creator reliability across brands, the "creator credit score", the acquirer-grade asset — all require one global identity node per creator that multiple workspaces link to. Retrofitting this means untangling every tenant's siloed handle strings.
2. **The creator-facing surface is inherently cross-tenant.** A creator logs in once and sees offers from every brand they relate to. Creator accounts therefore hang off CreatorIdentity, not off any workspace.
3. **Confidence and consent belong on the link, not the identity.** Brand X may have a consented, verified link to @serene.skincare while brand Y has only an inferred one. Same global identity; different epistemic status per tenant. This is also what makes "ambiguous matches are never asserted" implementable: `below_threshold` links exist, are queryable ("340 possible matches below your 85% threshold"), and are simply not asserted.

**Privacy boundary, stated precisely:** the global layer stores only what is public (handle, platform, public metrics) plus verification state. Everything commercial — orders, LTV, scores derived from purchase behaviour, consent — stays workspace-scoped. Cross-brand *aggregation* (the credit score) is a future product gated on creator-side consent (§10), not a side effect of the schema.

### 4.1 The three identity paths, mapped to link methods

| Brief's path | Link method(s) | Confidence class |
|---|---|---|
| **allday API** (checkout opt-in) | `checkout_optin` | First-party · High |
| **allday Referrals** (earned) | `code_in_caption` (deterministic), `click_pattern` (probabilistic), `claimed_at_payout` (declared + code-in-bio verified) | Earned · Proven |
| **Non-API matching** | `inferred_waterfall` | Inferred · Medium, never auto-asserted |

One waterfall engine, three entry points, one link table. The referrals lane's escalation ladder (spec §3.3) is a state machine over IdentityLink + ConsentReceipt: each rung upgrades method and adds a receipt.

---

## 5. Consent receipts

Append-only, evidence-carrying, per-event:

```
ConsentReceipt (workspace-scoped, immutable)
  person_id, captured_at, surface (checkout | reward_claim |
    creator_portal | import_with_attestation)
  scope[]:  identity_use | marketing_contact | program_enrollment |
            content_rights | payout_processing | cross_brand_profile
  text_hash + verbatim consent text version shown
  evidence: {ip, user_agent, order_id, checkout_session}
  revoked_at (revocation is a new fact, not an edit)
```

Decisions:

- **Receipts are immutable; revocation appends.** The record of what was agreed on July 4th survives the customer changing their mind on August 3rd — that's what makes it audit-grade.
- **Scope is granular and unbundled** (the GDPR posture the research flags as an EU differentiator). Checkout opt-in grants `identity_use`, not content rights; those arrive at deal signature. `cross_brand_profile` exists in the enum from day one and is granted by approximately nobody until the creator surface asks for it — that's fine; the slot existing is what matters.
- **The per-record consent badge** (teardown §4.2) is a view over this table. The sales artifact — "verified buyer, explicitly consented, purchase history attached" — is an export of it.
- **Deletion requests** (GDPR/CCPA): workspace-scoped erasure of the Person, with the receipt trail governing what was ever asserted. The global CreatorIdentity survives (it's public data); the links and commercial record don't.

---

## 6. Ingestion

Everything external lands as an **Event** in one append-only stream, then processors project it onto the domain:

```
[checkout snippet] [referrals telemetry] [source adapters]
[parse address]    [webhooks in]         [CSV import]
        │                 │                    │
        └────────► Event stream (append-only, raw payload kept)
                          │
        ┌── processors ──►┼──► Person upsert & merge candidates
        │                 ├──► ConversionEvents / Orders
        │                 ├──► IdentityLink candidates → waterfall
        │                 ├──► Attribution engine (§7)
        │                 └──► Ledger entries
```

Raw payloads are retained. Reprocessing must be possible — when the waterfall improves, yesterday's events should be re-scorable.

Components, in build order:

1. **The checkout snippet + allday API** — the moat, so its contract gets the most care. One JS snippet: renders the opt-in, captures consent + handle + checkout session, POSTs to a versioned public API. Design constraints: *versioned from day one* (semi-public, touched by merchants' developers, expensive to change), *degrades silently* (a broken snippet must never break a checkout — this is non-negotiable, one incident kills the install motion), *smallest possible surface* (capture and confirm; all intelligence server-side).
2. **Commerce source adapters** — Shopify first (OAuth app), then Stripe; the adapter interface is generic (WooCommerce, RevenueCat next). Normalize to typed ConversionEvents: `order | subscription_payment | signup | opt-in` — the typing is what makes verticals 2–5 in the brief "the same mechanic with a different conversion event" true in the schema and not just the deck.
3. **Referrals telemetry** — per-person codes and short links; click events with UA capture (platform inference), per-destination links, redemption events. Codes and links are **first-class objects** (owner, campaign, expiry, collision handling, reissuance) — a tracking code is a system, not an enrichment column (teardown §6.3). Note the spec's strategic call: build the *identification layer* and **ingest from** LoyaltyLion/Yotpo/ReferralCandy/GoAffPro rather than compete — those adapters use this same event path.
4. **The parse address** — `yourbrand@allday.me` per workspace; anything forwarded lands on the right record as a ledger event, unmatched mail goes to a triage queue. Dumb technology, disproportionate ingestion payoff (FUB's most underrated mechanic). Cheap to ship early.
5. **Webhooks out + open API** — read API on every tier from launch (GRIN gates theirs at $1,799/mo and caps requests; open export is a stated competitive attack and costs little once the ledger is the deep asset).

---

## 7. Attribution & the metrics only allday can compute

A first-class join, not a report:

```
AttributionRecord
  order/conversion_event → attributed person
  mechanism: code_redemption | tracked_link | manual
  attributed_at, method_version
  flags: new_vs_returning_customer, self_purchase
```

- **Codes lead, links follow, inference never.** Code redemption at checkout is deterministic and survives iOS/cross-device privacy erosion; links are cookie-dependent and honest about it. No probabilistic attribution in v1 — "a number finance can audit" means every attributed dollar traces to a mechanism you can show them.
- **Computed continuously, versioned, retroactively recomputable** when rules change (GRIN's attribution is not retroactive — documented weakness, cheap to beat given the raw event stream).
- **The differentiated cuts are schema requirements, and all are already satisfied by §3–4:** customer-sourced vs cold-sourced (needs `stage_history`), LTV-before/after (needs stage timestamps × orders on one record), new-vs-returning (needs order history on the person), code cannibalization (needs codes as objects with redemption data).
- **Commission accrues from attribution:** `PayoutLedger` — accrual per attributed order per terms, then approval → payment → reconciliation states. The ledger of what's owed exists from v1 **even though payment execution doesn't**: brands can see accruals and pay manually long before a payment rail ships. Rail choice (Stripe Connect vs Trolley vs defer) is **⚖ OPEN** — but the ledger means deferring the rail doesn't defer the accounting.

---

## 8. Deals and Programs

Two relationship containers, one shared payout/attribution substrate (teardown §3.10):

- **Deal** — high-touch, negotiated: SOW line items → contract → invoice, owner, stages, signals. What the prototype has. This is the agency-replacement object.
- **Program** — rules-driven, many-to-one: eligibility rules, commission ladder, self-serve/auto enrollment from a segment, cohort reporting. This is where the 400-creators-at-$200 volume game — the actual customer-base advantage — lives.

Both produce **Participations** (person × deal-or-program × terms), and everything downstream (codes, content deliverables, attribution, accruals) hangs off the participation, identically for both. That shared substrate is the architectural decision; the two containers are then mostly UI. **⚖ OPEN:** whether v1 ships both containers or Programs leads — the brief's thesis (invite your own customers, volume motion) argues Programs is closer to the core wedge, but Deals is what's already designed.

The **Signal engine** (stalled deals, counters, unreplied pitches, new opt-ins) runs over participations + ledger and emits ranked, reasoned action items. It is **one engine feeding three surfaces**: the Likely-to-Post home queue, per-deal signal chips, and notifications. Signals are computed rows (reason, evidence, rank, expiry) — the queue is a query, not a page.

---

## 9. The agent layer

Agents are **actors with skills operating on the same domain model** — no separate agent database, no re-keying (the brief's own argument for why agents matter).

- Each agent = a set of skills (jobs) over domain data: Reveal → scan runs + waterfall + scoring; Outreach → drafts + sequencing + reply tracking; Attribution → the §7 engine; Payout → accrual + reconciliation.
- **Every agent action is a ledger event with an agent actor.** The always-on demo timeline is a ledger query, and any customer can audit what the machine did — competitors' "AI layer" (GRIN's Gia) can't show its work against an event ledger.
- **Autonomy is graded per skill, and the default is draft-don't-send.** Outreach drafts; the operator sends (a stated product commitment in the brief, and GRIN's manager-gated order creation validates the pattern — automate *construction*, gate *triggering*). Reveal and Attribution run fully autonomously — they only compute. Payout execution is always human-approved in v1.
- Mechanically: background jobs on a queue + scheduler. No agent framework dependency in the core; the "agent" is a product concept, the infrastructure is jobs. LLM calls live behind one internal service (prompt versioning, cost metering per workspace, model swap).

---

## 10. Creator surface & cross-brand graph (build-later, design-now)

Not in v1 builds, but the schema carries them from day one — both hang entirely on decisions already made above:

- **Creator surface:** account on CreatorIdentity (global), sees every workspace they're linked to: opt-in confirmation → offer inbox → brief → content upload → payout status. The minimum viable page — "You're in. Here are the offers. Here's your link." — should follow fast behind checkout opt-in going live, because consent decays between checkout-yes and first contact (teardown §3.5).
- **Cross-brand graph:** aggregates over IdentityLinks + participations + delivery history, gated on the creator granting `cross_brand_profile` scope. Nothing to build now; the two-layer identity model and the consent scope enum are the entire future-proofing cost, and both are already in.
- **Content object** (deliverables, rights windows, approval flow, amplification handoff) and **seeding logistics** (zero-price orders via the commerce adapters, inventory sync, fulfillment loopback): deferred per teardown build order. Note only that *deliverables hang off participations* and *seeding orders are outbound commerce-adapter operations* — both slots exist in the model.

---

## 11. Stack

Boring, one deploy, chosen for iteration speed with a designed-but-unbuilt product:

- **Postgres** — one database: domain + event stream + RLS tenancy. No warehouse, no Kafka, no microservices at this scale.
- **TypeScript monolith** — Next.js (app + API routes) or Next.js + small Node service; team is already on Vercel/TS for the site. Public API (snippet, webhooks) versioned from day one, deployed as part of the same codebase.
- **Queue/scheduler in Postgres** (pg-boss or Graphile Worker) — jobs and agent runs without new infrastructure.
- **Object storage** (S3-compatible) for files/contracts/content, **Resend or Postmark + inbound parse** for email and the parse address.
- Managed Postgres (Neon/Supabase) + Vercel. **⚖ OPEN** — checkout-snippet latency and EU data residency (GDPR posture is a stated differentiator; an EU region default is worth considering) should drive final hosting choice, not preference.

What this stack refuses: separate analytics infra (attribution is Postgres queries until it isn't), an agent framework, event buses, and any second datastore. Every one of those is an extraction later if scale demands it; none is a rewrite.

---

## 12. ⚖ Open decisions needing a ruling

1. **Programs vs Deals in v1** (§8) — which container leads? (My read: Programs is closer to the thesis; Deals is what's designed.)
2. **Payment rail** (§7) — Stripe Connect / Trolley / defer-and-ledger-only. Accrual ledger ships regardless.
3. **Metering & pricing instrumentation** (§2, brief §06) — flat-per-workspace caps at ~$450–750/mo. The schema meters activated creators, participations, and attributed GMV per workspace from day one *regardless of pricing decision*, so the ceiling question stays open without a migration. Confirm the flat commitment was a decision.
4. **Hosting region / EU residency** (§11) — if the GDPR-clean posture is a sales differentiator, EU-default residency may belong in the pitch.
5. **Agency multi-workspace access** (§2.1) — users spanning workspaces is in the schema; is the agency use-case in or out of v1 *product*?
6. **Checkout snippet UX ownership** — merchant-styled vs allday-branded opt-in. Affects both opt-in rate (the #1 "what has to be true") and brand visibility. Wireframe-stage decision.

## 13. Mapping to the teardown's build order

The teardown's "Now" list (Likely-to-Post home, attribution rebuild, one-record collapse, scan-setup prominence) is all *presentation over this schema* — §3 (person + stages), §8 (signal engine), §7 (attribution cuts), §5 (consent badge). The "Next" list (creator surface, payments, parse address, Programs) each has its slot reserved: §10, §7, §6.4, §8. Nothing in the teardown requires a schema element this document lacks; the first build milestone is therefore the schema + ingestion spine (§3–§6), with UI able to proceed against it immediately.
