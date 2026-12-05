# Tiffin & Home-Chef Hub — Phase 4 (Customers, Ledger & Subscriptions) Implementation Plan

> **For agentic workers:** use superpowers:executing-plans (inline) or superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** A tiffin owner keeps an owner-managed customer list, records prepaid meal balance in an append-only ledger, and sets up standing subscriptions (weekday pattern per slot). A worker job turns each subscription meal into a real booking and order before the cutoff, deducts the meal from the customer's balance (a low balance still prepares the meal and flags it as owed), and honors skips and pauses. Subscribers manage skips and pauses through a private link. Everything stays inert behind `TIFFIN_ENABLED`.

**Architecture:** Same layering as phases 2-3: hand-written append-only SQL (`SECURITY DEFINER` functions in `app_private`, RLS-locked tables, 3-column composite foreign keys, audit in the same transaction), thin routes, services enforce authorization. Subscription bookings reuse the order-creation segment of `tiffin_book` through a shared internal core, so one code path creates tiffin orders.

**Tech Stack:** PostgreSQL + Drizzle (hand-written SQL), Zod 4, Vitest, Next.js (read `node_modules/next/dist/docs/` before touching routes/pages, per AGENTS.md), the existing worker maintenance pattern in `src/modules/jobs/worker.ts`.

**Spec:** [design](../specs/2026-11-21-tiffin-home-chef-hub-design.md), phase 4 of its Release order. **Status doc:** [docs/tiffin.md](../../tiffin.md). Phase 3 is merged (migrations 0118-0123).

## Global Constraints

- Inert unless `TIFFIN_ENABLED=true` and the outlet is `tiffin`; flag off or non-tiffin is indistinguishable not-found.
- Migrations are append-only SQL plus a `_journal.json` entry, numbered from the next free number at implementation time (planning time: `0124`). Never edit a merged migration; `tiffin_book`/`tiffin_book_at` (0119) change only through a new `CREATE OR REPLACE` that keeps their behavior byte-for-byte equivalent (proven by the existing 0119 tests).
- The whole phase needs the **Ordering** entitlement (`ordering.new`) to create customers, subscriptions and ledger entries (spec plan split). Reading existing data stays allowed after a lapse so owners can export; materialization stops when the entitlement is gone (fail closed) and says so on the dashboard.
- The ledger is a record of what the owner tracks. It is not an invoice, tax document or payment. Money is integer minor units, decimal strings at the edges; the app never moves money.
- Customer name, phone, address and the private-link token are private: never public JSON, logs, URLs or share-link payloads (beyond what phase 3 views already expose).
- Idempotency everywhere: one booking per subscription per slot-day (unique key); one ledger entry per idempotency key; queue redelivery and worker restarts cannot double-book or double-charge.
- No new npm packages; Linux ARM64; demo tenant untouched; new tables join the preserved list in `tests/demo-reset.test.ts`.
- Verification per task: `pnpm lint`, `pnpm typecheck`, the task's vitest files, `pnpm build` for UI tasks, `git diff --check`, Prettier on changed files.

## Decisions made in this plan (owner can overrule)

- **`tiffin_customers` is its own table** (name, phone, area, address, notes, status). It does not link to `crm_guests`: a separate table keeps erasure and the 90-day scrub independent of the CRM. Cost if wrong: a subscriber also appears in the CRM only if they order as a guest.
- **A customer has one balance per currency; the outlet currency is the only one allowed.** Balance = sum of ledger entries, derived (never stored). Owed = balance < 0.
- **Ledger entry kinds:** `top_up`, `meal_deduction`, `reversal`, `adjustment`. Signed minor units; a reason is required for reversal and adjustment; free-text reason is limited to 200 characters and must not hold contact details (hint text only). Update and delete are rejected by a database trigger, the same pattern as the POS ledger.
- **A subscription is (customer, slot kind, weekdays, one combo + add-ons, quantity, start date, optional end date, paused flag).** Prices come from the live combo at materialization time, not from a snapshot taken at signup; the deduction is the booked order total. A price change therefore changes future deductions, and the owner is told so in the editor.
- **Materialization horizon:** 7 days ahead, evaluated every 15 minutes. The booking is created as soon as the day enters the horizon, so skips remain possible until the slot cutoff; the booking and its deduction are reversed automatically when a skip arrives before the cutoff.
- **Delivery vs pickup** follows the customer record (delivery when the customer has an area and an address, else pickup), editable per subscription.
- **Owed meals** are still prepared. The job card flags them ("Balance owed") and a dues page lists customers with negative balance; nothing is cut off.
- **Subscribers' private link** (`/s/<token>`): hashed token, revocable and rotatable, noindex/no-store/rate limited, identical not-found for every non-match. It shows upcoming meals, lets the subscriber skip or restore a meal and pause or resume until the cutoff, and shows the balance as "as recorded by <outlet>". It never shows other customers or ledger notes.
- **Retention:** active customers' contact details are kept while the owner keeps them; deleting a customer erases name, phone, address and token hash in place and keeps ledger rows with amounts only (entry reason text is cleared). Delivery data of materialized bookings still follows the 90-day scrub from phase 3.
- **Pending acceptance:** subscription bookings are created `accepted` (the owner agreed to the plan), so they are counted, printable and shared like any accepted order.
- **Sales tax:** the phase 3 rule stands: a subscription outlet with live sales tax enabled does not materialize (fail closed, dashboard banner).

## Review Focus

- Materialization run twice, and killed and restarted mid-run: no duplicate booking and no duplicate deduction (the booking, order, outbox and deduction commit together or not at all).
- Ledger: update and delete rejected by the database for every role including the table owner; balance equals the sum; reversal path; negative balance flags owed without blocking; concurrent entries for one customer keep the sum correct.
- Skip before cutoff removes the meal and refunds exactly its deduction once; skip after cutoff is refused; pause skips every meal until resumed; ending a subscription stops future materialization but keeps history.
- Cutoff and DST boundaries (Europe/London 2026-03-29, America/New_York 2026-11-01) for materialization and skip windows.
- Cross-tenant and cross-outlet denial for every table and function; Free outlet cannot create; lapsed entitlement stops materialization but allows reads.
- Private-link scope: expired/rotated/revoked/unknown tokens look identical; no PII or ledger notes leak; rate limits fail closed.
- Job card totals still equal the bookings they summarize with subscription bookings included; owed flag shown only to roles that can see orders.
- Existing restaurant order flows and the phase 3 test files unchanged and passing.

## File Structure

| File                                                                                | Responsibility                                                                             |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `src/db/migrations/<n>_tiffin_customers_ledger.sql`                                 | Customers, ledger table with immutability trigger, owner functions, private-link functions |
| `src/db/migrations/<n+1>_tiffin_booking_core.sql`                                   | Extract the order-creation core from `tiffin_book_at` (behavior-identical redefinition)    |
| `src/db/migrations/<n+2>_tiffin_subscriptions.sql`                                  | Subscriptions, skips, materialization function, subscriber self-service functions          |
| `src/modules/tiffin/{customers,ledger,subscriptions}.ts`                            | Contracts and services                                                                     |
| `src/app/(dashboard)/dashboard/tiffin/{customers,subscriptions,dues}/`              | Owner UI                                                                                   |
| `src/app/(public-menu)/s/[token]/page.tsx`                                          | Subscriber private page                                                                    |
| `src/modules/jobs/worker.ts`                                                        | Materialization tick (reuses the maintenance pattern; advisory lock; observable logs)      |
| `tests/tiffin-{customers,ledger,subscriptions,materialize,subscriber-link}*.test.*` | Acceptance tests                                                                           |

## Tasks

### Task 1: Pre-flight investigation (read-only, writes a short findings note in the PR description)

- [ ] Confirm exactly which statements of `tiffin_book_at` (0119) create the order, items, status event, outbox row and booking, and which parts depend on a guest token/QR (so the core can be extracted without changing behavior). Confirm how `intake_source` and `expires_at` are set for a non-guest order.
- [ ] Find the POS ledger immutability trigger pattern to copy. Find how the Free-intake counter and entitlement helpers apply to an owner-initiated order (subscription meals should not consume the Free monthly order cap if the outlet has Ordering; confirm and record).
- [ ] Record the next free migration number and every place a new outlet-scoped table must be registered.

### Task 2: Customers (migration `<n>`, `customers.ts`, owner UI)

- `tiffin_customers(id, organization_id, outlet_id, name, phone, area_id, address, notes, status active|archived, link_token_hash, link_rotated_at, created_at, updated_at)`; unique `(outlet_id, phone)` among active; 3-column FKs; RLS enabled; direct privileges revoked.
- Functions (`tiffin_can write` + Ordering): `tiffin_customer_save`, `_archive`, `_erase`, `_list` (read), `tiffin_customer_link_issue` (returns the token once, rotates the previous one) and `_link_revoke`. Phone normalized to E.164 like guest bookings; audit rows; advisory lock per outlet.
- Owner UI: list with search, add/edit, archive, erase (confirm), issue/rotate/revoke link with the copy-once pattern from share links.
- Tests: CRUD and validation, duplicate phone, cross-tenant denial, entitlement gate, token returned once and only hashed, erase clears PII and keeps ids, privileges, UI states and a11y.

### Task 3: Ledger (same migration or its own, `ledger.ts`, owner UI)

- `tiffin_ledger_entries(id, organization_id, outlet_id, customer_id, kind, amount_minor bigint, currency, reference_booking_id, reason, idempotency_key, actor_id, created_at)`; unique `(outlet_id, idempotency_key)`; CHECK sign rules per kind (`top_up` > 0, `meal_deduction` < 0, others non-zero); trigger rejects UPDATE/DELETE/TRUNCATE for every role; RLS enabled.
- Functions: `tiffin_ledger_add(outlet, payload)` (top-up, adjustment, reversal of a named entry exactly once), `tiffin_ledger_read(customer)` (entries plus derived balance), `tiffin_dues_read(outlet)` (negative balances). Idempotent on key; a reused key with a different payload conflicts.
- UI: per-customer ledger with top-up form and reversal action, balance badge, honest copy ("a record you keep; not an invoice or payment"), dues page.
- Tests: immutability for app, worker and owner roles; reversal exactly once; concurrent top-ups; idempotency; balance equals sum; owed flag; cross-tenant; UI.

### Task 4: Booking core extraction (migration `<n+1>`)

- Redefine `tiffin_book_at` to delegate order creation to an internal `tiffin_create_order_core(...)`, with identical behavior; add `tiffin_create_subscription_order(...)` for the worker path (no token, accepted status, source `tiffin_subscription`). Prove equivalence: the entire existing 0119 booking test file passes unchanged, plus a new test that both paths produce identical order/item/outbox shapes.

### Task 5: Subscriptions, skips, pauses (migration `<n+2>`, `subscriptions.ts`, owner UI)

- `tiffin_subscriptions` and `tiffin_subscription_skips(subscription_id, local_date)`; unique `(subscription_id, local_date)`; owner functions to save, pause/resume, end and skip/unskip a date; validation that the combo is offered in that slot on the chosen weekdays (warn, not block: weekly menus may change).
- UI: subscription editor on the customer page, weekly pattern grid, upcoming meals preview with a price notice.
- Tests: validation, DST dates, skip/unskip, pause/end semantics, cross-tenant, entitlement.

### Task 6: Materialization function and worker job

- `app_private.tiffin_materialize(p_outlet, p_now)` (owner-run by the worker role): for each active, unpaused subscription and each slot-day in the horizon that is not skipped and not past cutoff, create the booking and order through the core and insert the deduction in the same transaction, guarded by the unique booking key; set `owed` when the post-deduction balance is negative. Entitlement or tax problems stop an outlet's run with a recorded reason, never an exception that kills the batch.
- Skip handling for already-materialized meals: cancel the order and write the reversal once.
- Worker tick every 15 minutes with an advisory lock, structured logs (counts only, no PII), retry with backoff like the demo scheduler, and a per-outlet batch bound.
- Tests: twice-run and restart-mid-run idempotency, negative balance still books and flags, skip-before-cutoff reversal, cutoff after skip refused, pause/resume, entitlement lapse, sales-tax refusal, DST dates, large batch bound.

### Task 7: Subscriber private page

- `tiffin_subscriber_read(token)`, `tiffin_subscriber_skip(token, date, skip boolean)`, `tiffin_subscriber_pause(token, paused)`: public, app-only, same identical-null non-match behavior as share links, per-token and per-source limits, no ledger notes or other customers. Page `/s/<token>`: upcoming meals, skip/restore until the cutoff, pause/resume, balance statement.
- Tests: scope and non-match identity, skip window, rate limits fail closed, noindex/no-store, no PII beyond the subscriber's own first name and meals, UI states.

### Task 8: Job cards, dues and erasure integration

- Job card packing/route gain a "Balance owed" flag per subscription order (roles that can read orders only); dashboard dues page; account-deletion flow erases customer PII and link tokens for the outlet's customers; phase 3 scrub unchanged for bookings.
- Tests: owed flag appears and disappears with top-ups, job card totals unchanged by subscription bookings, erasure keeps ledger sums, deletion flow.

### Task 9: Verification, docs, PR

- Docs: `docs/tiffin.md` (Phase 4 implemented, rules, operator notes: worker tick and logs, migration order and helper v7, retention and erasure, ledger is a record), ADR 032 update, roadmap line. Pre-enable checklist additions: worker materialization observed on a staging outlet, owner acceptance of price-at-materialization, real-device test of the subscriber page.
- Run lint, typecheck, every tiffin test, the orders/kitchen/reports/pos suites, `tests/db-schema-migrations.test.ts`, `tests/demo-reset.test.ts`, build, `node scripts/security/verify-api-boundaries.mjs`, `git diff --check`. Inertness check: no earlier migration edited, `submit_guest_order` and POS untouched, `tiffin_book` behavior identical.

## Open items for the owner

- Whether subscription meals should be exempt from the Free monthly order cap when Ordering is active (assumed yes).
- Whether subscribers should see their balance at all (assumed yes, labelled as owner-recorded).
- Whether a skipped meal before the cutoff should credit the balance (assumed yes, one reversal per skip).
- The combos-vs-Free-dish-cap decision and `kitchen.new` entitlement parity from phase 3 still stand.

## Execution notes (what changed during implementation)

- The ledger carries a fixed `reason_code` instead of free text, so immutable rows can never hold personal data; erasure keeps amounts only.
- Task 4 (core extraction) was replaced by a standalone materializer that repeats the order-write segment; `tiffin_book_at` is unchanged.
- Subscription orders are inserted `accepted` directly (no Kitchen Pro auto-routing).
- Migrations: 0124 (customers, ledger), 0125 (subscriptions, materializer, subscriber functions).
- Not built: the job-card "balance owed" flag and a separate dues page (dues are a banner and an API query).
