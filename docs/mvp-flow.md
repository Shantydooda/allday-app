# allday MVP — canonical flow

The MVP in one picture: Shant's core-flow diagram, annotated with the three build
realities (thank-you-page surface, install-time backfill, trimmed right side).
Details: `docs/api-build-spec.md` · scope: `docs/mvp-scope.md`.

```mermaid
flowchart TD
    CO["Shopify checkout\n(order placed — untouched by allday)"]
    TY["Thank-you / Order-status page\nONE card, checkout UI extension, all plans\ngift first, ask second — never breaks checkout"]

    CO --> TY

    TY --> API["allday_API\ncustomer opts in: social handle + scoped consent\n→ immutable consent receipt\n→ confirmation email (double-confirm)"]
    TY --> REF["allday_referral_API\nevery customer gets code + QR + share links\n(native Shopify discount codes)"]

    BF["Install-time backfill\nhistorical orders + customers\n→ table is full on DAY ONE"]

    API --> TBL
    REF --> TBL
    BF --> TBL

    TBL["allday records table\none person, one record — lifecycle stage, not separate tables\nopt-in customers: profiles enriched\nreferral customers: codes attributed (deterministic, via order webhook)\nbackfilled base: scored by non-API waterfall, threshold-gated"]

    TBL --> INV["Invite (IN MVP)\nselect → operator-sent email\n→ acceptance tracked → participation"]
    TBL --> LAL["Lookalike seed segments (free by-product)\nmodeling itself: POST-MVP"]

    style CO fill:#f4f2ef,stroke:#0b0b0c
    style TY fill:#fff3e6,stroke:#ff7a1a
    style API fill:#e8f1fc,stroke:#5b91d8
    style REF fill:#e8f1fc,stroke:#5b91d8
    style BF fill:#fff3e6,stroke:#ff7a1a,stroke-dasharray: 5 3
    style TBL fill:#f0f7f0,stroke:#2f7d4f
    style INV fill:#f0f7f0,stroke:#2f7d4f
    style LAL fill:#f4f2ef,stroke:#999,stroke-dasharray: 5 3
```

**The four numbers this flow must produce** (per workspace, from install #1):
checkout opt-in rate · active-sharer rate · historical match rate · revenue per invited creator.
