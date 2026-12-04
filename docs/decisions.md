# Architecture decisions

Approved by the product owner through 2026-10-15. Approval records the target, not implementation.

| ADR | Decision                                    | Status              | Consequence                                                              |
| --- | ------------------------------------------- | ------------------- | ------------------------------------------------------------------------ |
| 001 | SQLite WAL as primary store                 | Superseded by 006   | Historical scaffold only; no longer production target                    |
| 002 | Integer minor-unit money                    | Retained, clarified | Currency-aware precision, checked arithmetic and explicit rounding       |
| 003 | Stable opaque QR tokens                     | Retained            | Rebranding does not invalidate printed QR URLs                           |
| 004 | Modular monolith                            | Retained            | One codebase; independently runnable web and workers                     |
| 005 | Safe AI scaffolds                           | Retained, extended  | Providers remain off until configured, tested and authorized             |
| 006 | PostgreSQL + Drizzle/pg from starter        | Approved, pending   | Migrate dialect, async access, tests and data before ordering launch     |
| 007 | Two Redis workloads + BullMQ                | Approved, pending   | Non-evicting persistent queues separate from evictable caches            |
| 008 | Transactional outbox and idempotent workers | Approved, pending   | Recoverable delivery; no cross-store atomicity assumption                |
| 009 | Better Auth database sessions               | Approved, pending   | Explicit membership mapping, revocation and account migration            |
| 010 | SSE with persisted-event recovery           | Approved, pending   | Pub/Sub is not durable delivery; polling fallback                        |
| 011 | Linux ARM64 production                      | Approved            | Supersedes AMD64 host choice; audited shared Oracle ARM64 ERP host       |
| 012 | Dine-in and pickup, guest ordering          | Approved, expanded  | Restaurants/takeout/cloud kitchens; diner gateways and delivery deferred |
| 013 | Ink & Ember UI                              | Approved direction  | Ember Flow routine actions; Ink Press tactile actions; A/B/C feedback    |

## Rationale and tradeoffs

**006:** Shared restaurant write concurrency and future replicas favor PostgreSQL. Keep Drizzle,
review SQL migrations and add database-enforced tenant relationships. Do not maintain permanent
dual SQLite/PostgreSQL production paths. Connection pools and server maintenance become explicit
operational responsibilities.

**007:** Queue data must not be evicted to make room for cache entries. Separate Redis processes
provide separate memory policies; logical database numbers do not. Initially sharing a host saves
infrastructure but does not isolate host failure. Set finite retention and memory alerts.

**008:** Saving an order and enqueueing in Redis is not one transaction. Persist work intent with
the order, dispatch asynchronously, deduplicate consumers and reconcile incomplete effects.
Provider-side idempotency and reconciliation are needed for ambiguous external side effects.

**009:** Replace the early JWT scaffold while the app is young. Inventory existing users and
password hashes; verify hash compatibility before migration. Do not silently invalidate production
accounts or rely on organization plugins as outlet authorization.

**010:** Kitchen actions use regular HTTP requests; SSE covers downstream signals. Recovery uses
durable ordered events and an authoritative open-order snapshot, with a specified retention gap path.

**011 (revised 2026-10-15 after host audit):** Select the ARM64 ERP server rather than the
resource-constrained AMD64 micro VM. Build/test native modules on Ubuntu 24.04 ARM64. The audit
shows 4 visible ARM cores and 23 GiB usable RAM; the exact OCI shape/entitlement remains unconfirmed.
See [server inventory](server-inventory.md). Earlier AMD64-only guidance is superseded.

## Unresolved operational inputs

Host CPU/RAM/disk/OS are recorded in server-inventory.md. Confirm OCI shape/region, production
domain, peak ERP workload, burst/concurrent Food Minutes traffic, retention,
backup storage, availability SLO, RPO and RTO before sizing or production release. A copied table QR
is public: launch uses staff acceptance; stronger physical table-session controls can be added later.

## Product decisions approved 2026-10-15

[Product requirements](product-requirements.md) is the detailed contract for these additions.

| ADR | Decision                                 | Consequence                                                                                                         |
| --- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| 014 | Worldwide multi-outlet organizations     | Organization owns memberships; brands/outlets are many-to-many; menus and service points are scoped                 |
| 015 | Owner and composable scoped roles        | Creator has all operational permissions; staff acceptance is delegable                                              |
| 016 | Outlet-type onboarding                   | UI adapts to restaurant, cafe, takeout, cloud kitchen, hotel or mixed operations; dine-in/pickup are separate modes |
| 017 | Platform versus outlet currency          | Platform billing USD/INR; outlet transactions any supported local currency; no automatic mixed-currency totals      |
| 018 | Variants, add-ons and availability       | No business quantity cap; sold-out dishes stay visible/disabled; outlet-local schedules                             |
| 019 | Closing-time pending expiry              | Store service-session closing instant; atomic acceptance/expiry; accepted work continues                            |
| 020 | Permanent QR and separate repeat tickets | Explicit admin revocation; guest session independent; immutable snapshots and idempotent retries                    |
| 021 | Initial capacity envelope                | 25 owners, 50 restaurants/outlets and menus, 1,000 orders/hour; measured bursts and shared-ERP load required        |

Earlier single-outlet/India-only or dine-in-only guidance is superseded. Pickup details, complex
dish calculation examples, jurisdiction rules and complete UX remain explicit implementation inputs.

## Public demo (approved 2026-10-31)

| ADR | Decision                                                 | Consequence                                                                                                                                                                                 |
| --- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 022 | One shared public demo tenant on the production database | Supersedes "no production demo seed" for exactly one fixed tenant. Isolation relies on RLS, a hardcoded definer reset, a kill switch and tests. See AGENTS.md exception.                    |
| 023 | Periodic in-place reset instead of per-visitor sandboxes | Visitors share state; baseline restored every 30 minutes. Immutable POS ledger is excluded, so the demo outlet never enables POS.                                                           |
| 024 | All 236 catalogue dishes with sample (unverified) data   | Allergen, dietary and nutrition values are rule-derived samples, `verified:false`. Dishes without art use the generic plate placeholder until illustrations exist.                          |
| 025 | Demo-only bypass of the Kitchen Pro pilot gate           | `provision_demo_ops()` enables the demo kitchen and grants Ordering/Kitchen for ten years; owner-only, hardcoded to the demo outlet. Real outlets keep the two-operator pilot or paid path. |
| 026 | Drop the legacy `order_items.variant_id` foreign key     | Versioned-menu variant ids are not legacy rows; the FK rejected every guest order line with a variant. Order items are immutable snapshots. Migration 0061.                                 |
| 027 | Higher Ember daily budget for the shared demo actor only | Per-user/org budgets and table checks widened for `demo-owner`/`org-demo-outlet` (migration 0062); application-level per-source and daily caps bound real cost.                             |

## Public diner features (proposed 2 November 2026; all default off)

| ADR | Decision                                           | Consequence                                                                                                                                                                                                                                        |
| --- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 028 | Server-side, opt-in diner device profile           | httpOnly cookie `menuminute.guest`, only its SHA-256 stored (migration 0101). One organization per device, name and phone only, 180-day sliding expiry, scrubbed on forget, never created for the demo tenant. Flag `PUBLIC_DINER_DEVICE_ENABLED`. |
| 029 | Signal-only live order updates with polling backup | SSE says "changed"; the client re-reads authoritative tracking state, so a missed or repeated signal cannot show a wrong status. Bounded per process and source. Flag `PUBLIC_DINER_STREAM_ENABLED`.                                               |
| 031 | Per-order guest Web Push, empty payload            | Migration 0105. Opt-in per order via its tracking capability; 24-hour expiry; no personal data or order content stored or sent; shares `PWA_PUSH_*` gate, VAPID keys and outlet allowlist with staff push; never for the demo tenant.              |
| 030 | Verified ratings; comments only after approval     | One rating per ordered line via the order's tracking capability once served (migration 0103). Stars public from three ratings; comments appear only after manager approval. Flag `PUBLIC_DINER_REVIEWS_ENABLED`.                                   |

Enabling any flag in production needs the owner's approval of the matching privacy and cookie notice;
guest Web Push is implemented (ADR 031) and uses the existing staff push rollout gate.

## Tiffin and home-chef hub (approved 21 November 2026; phase 1 foundations implemented, inert behind `TIFFIN_ENABLED`; phases 2-4 planned)

| ADR | Decision                                                                                                                                                                | Consequence                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 032 | Tiffin planning layer creates real orders; delivery mode and slot link deferred to phase 3 with the order-function change; outlet type `tiffin` behind `TIFFIN_ENABLED` | Orders come from `app_private.submit_guest_order` (migration 0107), which validates against `restaurants.fulfillment_modes` (CHECK `fulfillment_valid`: dine_in/pickup only), so a delivery mode or order-to-slot link cannot land earlier. Phase 3 changes both in one migration. See [spec](superpowers/specs/2026-11-21-tiffin-home-chef-hub-design.md) and [status](tiffin.md).                                                   |
| 033 | Public Tiffin demo outlet: a second fixed demo tenant (`org-demo-tiffin`)                                                                                               | Owner-approved 2026-12-04. Separate organization so the restaurant demo's reset cannot touch it; same shared `demo-owner`; operator-only provisioning, worker-only hardcoded reset (migration 0130), guard allowlist, Ordering granted to that org alone. Customers, subscriptions and the append-only ledger are excluded. See [ADR 033](#adr-033-public-tiffin-demo-outlet-a-second-fixed-demo-tenant) and [demo runbook](demo.md). |

ADR 032 phase 2 (weekly menus, combos, public view, date overrides, pre-tax quote) is implemented and inert behind `TIFFIN_ENABLED`; phases 3-4 are planned. Decided in phase 2: edits take effect immediately, are audited, and last write wins per outlet (advisory lock); a date override replaces that day's menu (closed offers nothing); weekday 0 = Sunday; archived combos are never offered or quoted and keep their stored currency; combo currency is set by the server from the outlet and an outlet currency change is blocked while a non-archived combo differs; 200 non-archived combos per outlet is an abuse bound, not a plan limit (whether combos count against the Free 20-dish cap is an open owner decision); cutoff and capacity are stored but not editable or enforced until phase 3. See [status](tiffin.md).

ADR 032 phase 3 (booking, delivery, job cards, share links) is implemented and inert behind `TIFFIN_ENABLED`. Rulings: booking creates real orders through `app_private.tiffin_book` (it does not redefine `submit_guest_order`); delivery orders can only come from that function; a delivery order uses the pickup lifecycle labelled "Ready for delivery"/"Delivered"; capacity counts live non-failed orders; bookings are refused while live sales tax is enabled (fail closed); the route list, printing and share links need the Ordering entitlement while prep and packing stay Free; share links are revocable, hash-only and expire six hours after the slot; delivery addresses, notes and guest phones are erased 90 days after the meal date by a worker job. Open: combos vs the Free dish cap, `kitchen.new` parity with the CRM entitlement, tax for tiffin. See [status](tiffin.md).

ADR 032 phase 4 (customers, ledger, subscriptions) is implemented and inert behind `TIFFIN_ENABLED`. Rulings: `tiffin_customers` is its own owner-managed table (not the CRM); the prepaid ledger is append-only (database trigger), balance is derived, entries carry a fixed reason code and no free text, and it is a record, not an invoice or payment; subscriptions are weekday patterns booked by a worker materializer up to 7 days ahead into accepted orders with one deduction per meal (idempotent per subscription and date, per-meal sub-transactions, price at booking time); a low balance never blocks a meal; skips and pauses before the cutoff cancel the order and reverse the deduction once; subscribers use a hashed private link; the materializer repeats the order-write segment of `tiffin_book_at` instead of refactoring it. Not built: job-card "balance owed" flag and a dedicated dues page. See [status](tiffin.md).

## Worldwide geographic scope clarified 2026-11-03

Issue #8 owner direction: operate MenuMinute for restaurants worldwide. This reconfirms
ADR 014 and ADR 017 for geographic onboarding, local outlet currency and non-fiscal
features. It **does not** approve any country's statutory taxes or invoices, mandate
unsupported cross-border payment processing, or override provider/entitlement gates.
See [worldwide commercial boundaries](worldwide-commercial-launch.md) for the scoped
implementation, versioned money fixtures, deferred payment/provider checks and
outstanding jurisdiction-by-jurisdiction approvals. Issue #8 stays open for those decisions.

## ADR 033: Public Tiffin demo outlet (a second fixed demo tenant)

Status: accepted by the owner on 2026-12-04; implemented in migration 0130. Supersedes only the "one fixed tenant"
wording of ADR 022; every other demo isolation rule stands.

- **Decision:** add a second, separate demo tenant, `org-demo-tiffin` / `demo-tiffin` (public id
  `demo-annapurna-home-kitchen-tiffin`), owned by the same shared `demo-owner`, so visitors can explore weekly
  menus, booking, job cards, delivery areas and share links. It is a separate organization so the restaurant demo's
  organization-wide reset can never touch it and the reset functions stay hardcoded per tenant.
- **Safety:** the same controls as ADR 022: operator-only provisioning with the migration-owner URL and
  `ALLOW_DEMO_PROVISION=true` after a verified backup (`scripts/demo-provision-tiffin.ts`); a worker-only reset
  hardcoded to the demo ids that refuses unless `is_demo_data`; an allowlist in the request guard for the menu,
  combos, areas and share-link routes of that outlet only; Ordering granted to `org-demo-tiffin` alone; no outbound
  email, payment or paid AI; all data is sample data with made-up names and numbers.
- **Exclusions (by design):** Tiffin customers, subscriptions and the ledger are not in the demo. The ledger is
  append-only, so a reset could not clear it. Their routes are blocked and the reset raises if rows ever appear.
- **Cost if wrong:** another demo tenant to keep in step with schema changes (the reset function lists the Tiffin
  tables it restores) and one more reset every 30 minutes.
