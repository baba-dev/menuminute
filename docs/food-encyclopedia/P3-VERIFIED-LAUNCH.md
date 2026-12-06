# P3 — Atlas verified-launch engineering

## Scope and review order

P2 PR #368 is merged. This branch is deliberately a draft release candidate with seven reviewable primary subphases and subsequent hardening commits.

- A: protect unsaved edits and label filtered counts. The dedicated /editorial workspace has scoped research, author, reviewer, publisher and administrator roles, with SQL live-session/MFA checks and superadmin-only role grants. The platform admin guard is unchanged. Immutable revision comparison is read-only and role-gated. Scheduled publishing pins the approved revision, requires step-up, checks current publishing authority at execution and cancels stale schedules. Worker can only process due records.
- B: explicit, bounded research jobs. Operators supply source URLs and original research notes; the worker can discover source leads through the fixed Brave Search endpoint and approved publisher allowlist, but never fetches arbitrary URLs. The existing configured provider registry is used. No silent fallback/retry; a stale lease fails instead of risking a duplicate bill. No provider calls unless enabled. An atomic worker-only reservation bounds estimated provider spend on a rolling 24-hour basis; ambiguous failures retain their reservations. Paragraph evidence maps to the exact immutable source URLs and is visible in reviewed articles; mapped drafts cannot submit with missing citations. The discovery-to-research workflow is implemented; original pages must be checked by the operator before draft generation. Live provider acceptance remains outstanding.
- C: published related-article gateway, quick answer and search filters. No unapproved preview in production. Typed canonical relationships and ranked title/alias/full-text/trigram discovery are implemented. Debounced native search suggestions are served by an independent rate-limited endpoint.
- D: optional exact-title/alias links on browse-only menus plus a manual Studio lookup. Authorized outlet managers can control an independently versioned preference. Explicit opt-out takes precedence over the legacy operator allowlist. Optional aggregate Atlas signup-link and new-account landing attribution is included.
- E: separate Atlas sitemap and operational editorial metrics. No new tracking cookies or third-party analytics. Optional first-party aggregate events count views, clicks and deduplicated recent account landings; they are not unique users or causal conversion rates. A dedicated sitemap index supports 45,000-article slices, and optional read-only Google Search Console reports use a verified property with an hourly cache. Live credential acceptance remains outstanding.
- F: 30 private source-linked draft candidates, with paragraph evidence and structural quality checks, plus public editorial policies. These are unreviewed: independently validate every source URL and claim, attest any artwork rights, and obtain human approval before publishing. No launch guides are automatically published.
- G: automated acceptance coverage and operational handoff. CI and independent security review must pass; no live deployment is authorized by this branch.

## Configuration (default off)

- FOOD_GSC_ENABLED=true enables Search Console reports using FOOD_GSC_PROPERTY and FOOD_GSC_SERVICE_ACCOUNT_JSON. The credential is server-only; grant the service account read access to the verified property. Submit /explore/sitemap-index.xml manually. Reporting uses final 28-day web data and the Atlas URL prefix.

- FOOD_RESEARCH_DISCOVERY_ENABLED=true, FOOD_RESEARCH_BRAVE_API_KEY, FOOD_RESEARCH_SEARCH_MICROUSD (cost per search), FOOD_RESEARCH_SOURCE_HOSTS (comma-separated approved publishers) enable optional metered source discovery. Each search consumes a queued job and the shared reservation budget.

- FOOD_ATLAS_ANALYTICS_ENABLED=true enables aggregate Atlas event collection only after privacy review; keep off until the notice and rate-limited production edge are accepted.

- FOOD_RESEARCH_ENABLED=true enables the private generation desk and worker polling only when approved AI registry models are already configured. Set consistently on web and worker. Platform cap: ten requests per rolling day, five queued/running, 3,000 output tokens per call, 30 second provider timeout. Set FOOD_RESEARCH_PROVIDER (nvidia or cloudflare), FOOD_RESEARCH_INPUT_MICROUSD_MTOK, FOOD_RESEARCH_OUTPUT_MICROUSD_MTOK and FOOD_RESEARCH_DAILY_CAP_MICROUSD to positive integers using the approved model tariff. Missing settings disable generation. The reservation is a conservative estimate, not an invoice guarantee; validate actual provider metering before activation. User-provided research notes go to the configured provider; never paste private customer data.
- FOOD_ATLAS_MENU_SELF_SERVICE_ENABLED=true enables merchant opt-in. Default off; opt-out always respected.
- FOOD_ATLAS_MENU_OUTLETS is a comma-separated list of explicit outlet IDs with merchant approval. Leave unset by default. Ordering-enabled outlets are excluded even if listed.
- Never enable AdSense as part of P3.

## Release checks

1. Reconcile migration journal with main; all migrations append-only, no destructive rollback. Back up and verify the release before automatic activation.
2. CI: formatting, typecheck, ARM64 production build, all PostgreSQL/Redis and browser shards; inspect the exact SHA.
3. Independent SQL review: worker cannot arbitrarily publish or read private article tables; only the narrow due-schedule gateway may publish the exact approved revision; actor and session checks; step-up consumed; budget and lease concurrency; only published relations and menu matches.
4. Run a live approved-provider smoke test with disposable research notes; check usage and failure state. Inspect web/worker configuration parity.
5. Review mobile, dark/light and keyboard workflows, verify sitemap/robots and live Core Web Vitals. Register the domain in Search Console manually.
6. Research and independently review each launch guide and media license. Publish only via existing P2 gateway; do not seed public articles from the brief manifest.
7. Use the established release helper backup/health/ERP coexistence gates. Verify no change to orders, checkout, POS or KDS.

Rollback: disable research and clear the outlet allowlist; previous web/worker releases ignore the additive schema. Keep the ledger and data intact. Emergency unpublish uses the existing step-up command.
