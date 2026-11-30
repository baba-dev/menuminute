# Tiffin & Home-Chef Hub — Phase 3 (Day Booking, Delivery & Job Cards) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A guest can book a combo meal for a specific date and lunch/dinner slot (pickup or owner delivery), the booking respects the owner's cutoff and meal cap, it becomes a real order in the existing order and kitchen flow, and the owner gets job cards (prep totals, packing list, delivery route) they can print and share.

**Architecture:** A new `SECURITY DEFINER` function creates the booking and its ordinary `orders`/`order_items`/status/outbox rows in one transaction (the insert path `submit_guest_order` uses in migration 0020), serialized per slot-day by an advisory lock. `submit_guest_order` is **not** redefined. Capacity is derived from live orders, so cancellations and expiry release it with no counter to drift. Job cards are read models over bookings joined to orders. Share links are expiring, revocable, hashed tokens.

**Tech Stack:** PostgreSQL + Drizzle (hand-written SQL), Zod 4, Vitest, Next.js (read `node_modules/next/dist/docs/` before touching routes, pages or server/client boundaries, per AGENTS.md).

**Spec:** [docs/superpowers/specs/2026-11-21-tiffin-home-chef-hub-design.md](../specs/2026-11-21-tiffin-home-chef-hub-design.md), phase 3 of its Release order (delivery mode and the order-to-slot link were deferred here by ADR 032). Phases 1-2: [phase 1 plan](2026-11-21-tiffin-hub-phase-1-foundations.md), [phase 2 plan](2026-11-22-tiffin-hub-phase-2-weekly-menus-combos.md).

## Global Constraints

- Everything stays unreachable unless `TIFFIN_ENABLED=true` and the outlet is `tiffin`; flag off or non-tiffin behaves as not-found, indistinguishably.
- Migrations are append-only hand-written SQL plus a `_journal.json` entry. Use the **next free number at implementation time** (at planning time `0118`; main's `0115_receipt_upi_payment` and our `0116`/`0117` are taken); never edit earlier migrations; no `db:push`.
- `app_private.submit_guest_order` and every restaurant checkout path stay untouched. Restaurants must not be able to create `delivery` orders.
- Server prices and availability are authoritative: a booking re-prices from the live combos in its own transaction; the client total is only a guard (mismatch => conflict, re-quote). Money is integer minor units (`bigint` in TS), serialized as strings; quantities are positive whole numbers with **no hidden cap** beyond safe representability and bounded request size.
- Tenant isolation: every function checks org and outlet on every query; public functions resolve the QR token like `free_menu_public` plus `outlet_type='tiffin'` and return NULL/not-found on any non-match. No organization ids in public output.
- Customer addresses and phones are private customer data: never in public JSON, logs, URLs or the public tracking payload; job-card exports and share links expose only what each view needs.
- Public routes follow `src/app/api/public-orders/route.ts` (origin, JSON content-type, `boundedBytes`, verified source, rate limits, no-store, identical 404s). The live-Nginx block for `/api/public-tiffin` already exists as an operator action; new public paths must live under that prefix so no new edge change is needed.
- Idempotent submission: one scoped client key maps to one canonical request hash and one result; a reused key with a different payload conflicts.
- No new npm packages; Linux ARM64 only; demo tenant untouched; new outlet-scoped tables stay on the preserved list in `tests/demo-reset.test.ts`.
- Verification before completion per task: `pnpm lint`, `pnpm typecheck`, the task's vitest files, `pnpm build` for UI tasks, `git diff --check`, Prettier on changed Markdown.

## Decisions made in this plan (owner can overrule; each is a ruling to record)

- **One booking = one outlet-local date + one slot.** A multi-day cart is out of scope (phase 4 subscriptions cover repeats). Cost if wrong: guests place several bookings.
- **Delivery uses the pickup lifecycle** (`pending -> accepted -> preparing -> ready -> collected`); no new status value. Owner UI and tracking label `collected` as "Delivered" for `delivery` tickets (presentation only). Cost if wrong: add a status later; SQL guards, reports and the kitchen stay unchanged for now.
- **Cutoff instant** = outlet-local (date + slot start) minus `cutoff_minutes_before`, computed on the real instant (DST-correct) and snapshotted on the booking; bookings after it are rejected by the server regardless of cached pages.
- **Capacity counts meals** = sum of combo quantities (add-ons do not count) over the slot-day's non-failed bookings (`pending, accepted, preparing, ready, collected`); `rejected, cancelled, expired` release capacity. `capacity IS NULL` means unlimited.
- **Pending bookings expire at the slot's end instant** (`orders.expires_at`), so the existing expiry flow handles unaccepted bookings.
- **Booker identity:** name and phone are required for tiffin bookings only (phone normalized like the CRM does); delivery also needs an address line, an owner-defined area and optional notes. Stored in a private bookings table, not on `orders`.
- **Payment is outside the app:** bookings are created `unpaid`; staff use the existing flows to mark payment; the phase 4 ledger handles balances.
- **Entitlements:** a booking is a new order, so it follows the same entitlement and Free-intake rules as guest orders (reuse the helpers 0079/0107 use). Per the spec's plan split: on-screen prep totals and packing list are Free; printing, the delivery route list and share links need the Ordering plan.
- **Sales tax:** tiffin bookings carry zero tax. If the outlet has live sales tax enabled (migration 0107), booking is refused with a clear message (fail closed) until a later phase integrates tax snapshots. Cost if wrong: such outlets cannot take tiffin bookings yet.
- **Job cards count** `pending, accepted, preparing, ready, collected` and show a pending count; they lock at the cutoff (bookings made before it remain editable only by staff status changes).
- **Share links** are single (slot, date, view) scope, expire at the slot's end + 6 hours (outlet-local), revocable, stored hashed, read-only, `noindex`, rate limited; the prep view carries no personal data.
- **Address retention:** addresses are scrubbed 90 days after the slot date by a worker job (named constant). Open owner decision; documented as a pre-enable gate.

## Review Focus

- The last meal in a slot booked simultaneously from two connections: exactly one succeeds; cancel/reject/expire releases it.
- Cutoff boundary to the minute, in `Europe/London` on 2026-03-29 and `America/New_York` on 2026-11-01; a stale cached page cannot book after cutoff.
- Duplicate submit returns the original booking; same key with a different cart conflicts; price changed after viewing => conflict with a fresh quote.
- A delivery ticket shows up in the staff orders workspace and kitchen with the right label and its address (staff-authorized only); a restaurant outlet still cannot create or select `delivery`.
- Job card totals equal the bookings they summarize (add-ons, multiple quantities, cancelled/rejected excluded); the route list groups by area and handles bookings without an area.
- Share link: expired, revoked, wrong slot/date/view and unknown token all return the same not-found; prep view contains no names, phones or addresses; token not stored in clear.
- Outlets with live sales tax, or lacking entitlement/free-intake capacity, are refused clearly and create nothing.

---

## File Structure

| File                                                                                               | Responsibility                                                                     |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `src/db/migrations/<next>_tiffin_delivery_mode.sql`                                                | Widen fulfillment constraints; delivery only for tiffin outlets                    |
| `src/db/migrations/<next+1>_tiffin_bookings.sql`                                                   | Bookings table, booking function, job-card read functions, public tracking helpers |
| `src/db/migrations/<next+2>_tiffin_share_links.sql`                                                | Share-link table and functions, address scrub function                             |
| `src/modules/tiffin/booking.ts` (create), `service.ts` (modify)                                    | Booking command, job cards, share links                                            |
| `src/app/api/public-tiffin/[publicMenuId]/book/route.ts` (create) and job-card routes              | Thin routes                                                                        |
| `src/components/tiffin/public-booking.tsx`, `src/app/(public-menu)/m/[publicMenuId]/week/page.tsx` | Guest booking UI                                                                   |
| `src/app/(dashboard)/dashboard/tiffin/job-cards/**`, `.../areas/**`                                | Owner job cards, print, areas                                                      |
| `src/app/(public-menu)/j/[token]/page.tsx`                                                         | Public share page                                                                  |
| orders surfaces listed in Task 2                                                                   | `delivery` mode across TS                                                          |

---

### Task 1: Delivery mode in the database

**Files:** Create the migration `<next>_tiffin_delivery_mode.sql` and its journal entry; Test: `tests/tiffin-delivery-mode.integration.test.ts`.

**Interfaces:** Produces: `restaurants.fulfillment_modes` may contain `delivery`; `fulfillment_valid` becomes `cardinality(...)>0 AND fulfillment_modes <@ ARRAY['dine_in','pickup','delivery']`; a new CHECK `delivery_only_tiffin` (`outlet_type='tiffin' OR NOT ('delivery' = ANY(fulfillment_modes))`) keeps `pickup_only_types` valid; `orders.fulfillment_mode` accepts `delivery` (check for any existing CHECK on `orders` and widen it). `submit_guest_order` and the 0107 wrappers are unchanged.

- [ ] **Step 1: Write failing tests:** a tiffin outlet may store `['pickup','delivery']` and `['delivery']`; a restaurant, cafe or cloud_kitchen outlet cannot store `delivery` (SQLSTATE `23514`, pinned constraint names); an `orders` row with `fulfillment_mode='delivery'` inserts for a tiffin outlet; existing modes unchanged; `submit_guest_order` for a restaurant with a payload asking `delivery` still fails with "Invalid fulfillment mode" (read the exact error in 0020:118); the migration is idempotent under the ledger.
- [ ] **Step 2: Run** the file. Expected: FAIL.
- [ ] **Step 3: Write the migration** (drop and re-add the two constraints; rollback in the header: re-narrow only after confirming no `delivery` rows exist).
- [ ] **Step 4: Run** the new file, `tests/db-schema-migrations.test.ts`, `tests/demo-reset.test.ts`, `tests/online-ordering.integration.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(tiffin): allow delivery fulfillment for tiffin outlets`.

---

### Task 2: Delivery mode across the TypeScript surfaces

**Files:** Modify only where `"dine_in" | "pickup"` is hard-coded: `src/modules/orders/{workspace,presentation,contracts}.ts`, `src/modules/reports/{service,contracts}.ts`, `src/modules/kitchen/service.ts`, `src/components/orders/{ticket,types}.tsx`, `src/lib/hospitality-order-status.ts`, `src/modules/pos/thermal-view.ts`, `src/modules/restaurants/service.ts` (`tiffinFulfillmentModes`: a tiffin outlet's modes are a non-empty subset of `pickup`/`delivery`), onboarding and settings forms (tiffin shows "Pickup" and "Owner delivery" checkboxes; Dine-in stays disabled). Test: `tests/tiffin-delivery-surfaces.test.ts`.

**Interfaces:** Produces: a single exported `FulfillmentMode = "dine_in" | "pickup" | "delivery"` constant list in `src/modules/orders/contracts.ts` used by those surfaces; guest checkout (`orderSubmissionSchema`) keeps accepting only `dine_in` and `pickup`. Display rule: for `delivery`, status `collected` reads "Delivered" and `ready` reads "Out for delivery / ready".

- [ ] **Step 1: Grep** every `dine_in`/`pickup` literal and enum in `src` (`rg '"pickup"' src`) and list each in the task report with the decision (extend, leave, or N/A with a reason). Do not change restaurant behavior.
- [ ] **Step 2: Write failing tests:** the workspace filter and presentation accept `delivery`; reports group `delivery` separately (no silent miscount as dine-in); thermal receipt and status copy for delivery; `orderSubmissionSchema` still rejects `delivery`; `tiffinFulfillmentModes(["delivery"])` and `["pickup","delivery"]` pass and `["dine_in"]` still rejects; onboarding and settings tiffin forms offer Pickup/Delivery only.
- [ ] **Step 3: Run** the file. Expected: FAIL.
- [ ] **Step 4: Implement** the surface changes with the exact copy above.
- [ ] **Step 5: Run** the new file, every existing orders/reports/kitchen/onboarding/pos test that mentions fulfillment, `pnpm lint`, `pnpm typecheck`, `pnpm build`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(tiffin): understand delivery tickets across orders, kitchen and reports`.

---

### Task 3: Booking function and schema

**Files:** Create `<next+1>_tiffin_bookings.sql` and journal entry; Test: `tests/tiffin-booking.integration.test.ts`.

**Interfaces:**

- Table `tiffin_bookings(id, organization_id, outlet_id, order_id, slot_id, local_date, slot_kind, meals int, cutoff_at timestamptz, delivery_area_id null, delivery_address null, delivery_notes null, created_at)` with the phase 1 3-column composite FKs, `UNIQUE (organization_id, outlet_id, order_id)`, RLS enabled, direct access revoked from `menuminute_app` and `menuminute_worker`.
- `app_private.tiffin_book(p_token text, p_payload jsonb) RETURNS jsonb` (`SECURITY DEFINER`, `GRANT` to `menuminute_app` only; payload keys, all validated in SQL: `clientSubmissionKey`, `requestHash`, `localDate`, `slotKind`, `fulfillmentMode` (`pickup`|`delivery`), `lines[{comboId,addonIds,quantity}]`, `quotedTotalMinor`, `customerName`, `customerPhone`, `deliveryAreaId`, `deliveryAddress`, `deliveryNotes`, `notes`). Returns `{orderId, trackingToken, orderNumber, status, totalMinor, currency, localDate, slotKind, fulfillmentMode, isDuplicate}`.
- Order of work inside the function (follow `submit_guest_order` from migration 0020, read it and the 0079/0107 helpers first): resolve token as `free_menu_public` + `outlet_type='tiffin'`; advisory lock on `outlet:key` then idempotency lookup on `orders.client_submission_key`; lock `tiffin:<slot>:<date>`; verify the combos are offered that date and slot with the same rule as `tiffin_public_offer` (override replaces the weekday menu); reject past cutoff; count meals under the lock and reject over capacity; fulfillment mode must be in the outlet's `fulfillment_modes`; delivery needs a same-outlet area and address; reject if live sales tax is enabled (fail closed); apply the entitlement / Free-intake check exactly as guest orders do; re-price (combo price + add-on prices) x quantity with checked arithmetic; compare with `quotedTotalMinor` (`40001` on mismatch); insert `orders` (`fulfillment_mode`, `requested_fulfillment_at` = slot start instant, `expires_at` = slot end instant, `business_date` = the slot's local date, status `pending`, `payment_status` `unpaid`, next order number from `app_private.next_order_number`), `order_items` (`dish_id` = combo id, `item_name` = combo name, `selected_options` = add-ons snapshot, `notes` for the combo's item summary), the status event and the `order.created` outbox event, then the `tiffin_bookings` row.

- [ ] **Step 1: Write failing tests** (real PostgreSQL; seed with the phase 2 helpers): happy path pickup and delivery creates the order, items, event, outbox and booking rows with correct snapshots and totals (Veg Thali 12000 + extra roti 1000 x3 = 39000); idempotent retry returns `isDuplicate: true` with the same ids; same key with a different hash conflicts; price drift => `40001`; after cutoff rejected at the exact boundary and one minute before is accepted (London 2026-03-29, New York 2026-11-01); capacity: two connections racing for the last meal => exactly one succeeds, rejecting the other with a clear error, and after the winner is cancelled (use the existing order transition) the slot reopens; combo not offered that date, archived combo, add-on from another combo, quantity 0, fractional, 101 lines => rejected; delivery without area/address, with a foreign-outlet area => rejected; restaurant outlet token => NULL-like not-found; flag handling is in the service (Task 4); sales-tax-enabled outlet => refused and nothing created; app role cannot read `tiffin_bookings` directly; worker cannot execute the function.
- [ ] **Step 2: Run** the file. Expected: FAIL.
- [ ] **Step 3: Write the migration.** Pin `search_path`, `REVOKE ALL FROM PUBLIC`, no dynamic SQL, org+outlet scoping everywhere, all input validated in SQL with `22023` and safe messages; header states the rollback.
- [ ] **Step 4: Run** the new file, `tests/db-schema-migrations.test.ts`, `tests/demo-reset.test.ts`, the guest-order integration tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(tiffin): add booking function creating real orders`.

---

### Task 4: Booking service, route and tracking

**Files:** Create `src/modules/tiffin/booking.ts`, `src/app/api/public-tiffin/[publicMenuId]/book/route.ts`; Modify `src/modules/tiffin/rate-limit.ts` (a `book` operation with its own named limits); Test: `tests/tiffin-booking-service.integration.test.ts`, `tests/tiffin-booking-route.test.ts`.

**Interfaces:** Produces `bookTiffin(token: string, raw: unknown): Promise<BookingResult>` — flag gate first, Zod-strict parse (`tiffinBookingInputSchema`: key UUID, date, slot, mode, lines, `quotedTotalMinor` as a decimal string, contact fields with bounds and E.164 phone normalization like `src/modules/crm`), compute the canonical request hash server-side (never trust a client hash), call `tiffin_book`, map `40001` -> `ConflictError` with a fresh quote hint, `22023` -> `ValidationError` (safe messages only), over-capacity and past-cutoff to stable codes (`TIFFIN_SOLD_OUT`, `TIFFIN_CUTOFF_PASSED`). Tracking reuses `app_private.track_guest_order` through the existing public order tracking route/page; its payload must carry **no** address (verify). The route mirrors `public-orders` (origin, content-type, 16 KiB `boundedBytes`, source and token limits, no-store, identical 404s).

- [ ] **Step 1: Write failing tests:** service error mapping and flag-off not-found; route order of checks (flag, origin, content-type, rate limit, token, bounds); a booking can be tracked through the existing tracking endpoint with the returned token and the response contains no address or other bookers' data; abuse limits fail closed.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** the service, schema, rate-limit operation and route.
- [ ] **Step 4: Run** the new files, `tests/tiffin-routes.test.ts`, `tests/tiffin-rate-limit.test.ts`, `node scripts/security/verify-api-boundaries.mjs`, `pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(tiffin): add booking service and public booking route`.

---

### Task 5: Guest booking UI

**Files:** Create `src/components/tiffin/public-booking.tsx` (+ CSS), extend `src/app/(public-menu)/m/[publicMenuId]/week/page.tsx` and `src/components/tiffin/public-week.tsx`; Test: `tests/tiffin-public-booking.test.tsx`.

**Interfaces:** Consumes `publicWeek` (Task 3 of phase 2), `quoteSelection`, `bookTiffin`/the route. Replaces the "Booking opens soon" notice with a booking flow: choose a day and meal that is open and before cutoff, pick combos, add-ons and quantities, see the server quote, choose Pickup or Delivery (only modes the outlet offers), enter name/phone (and area/address for delivery), review, submit with a generated idempotency key, show confirmation with the tracking link. States: loading, sold out, cutoff passed, price changed (show the new total and require re-confirmation), network failure (retry reuses the same key), success. Honest copy: payment is arranged with the owner; no promises of delivery times beyond the slot window; no allergen claims.

- [ ] **Step 1: Write failing component tests:** body built from the selection (exact JSON incl. string total), idempotency key reused on retry and changed after a changed cart, conflict shows the new quote and does not submit silently, sold-out and cutoff states disable submission with an accessible explanation, delivery requires address/area, phone/name validation messages, accessibility (labels, `role=alert`, focus after errors), no PII in URLs, copy checks.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** the flow (client component for the interactive part; the page stays a server component and passes plain data).
- [ ] **Step 4: Run** the new test, the phase 2 public week tests (update only the notice expectation), `pnpm lint`, `pnpm typecheck`, `pnpm build`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(tiffin): add guest booking to the public weekly menu`.

---

### Task 6: Job-card read models and service

**Files:** Add the read functions to `<next+1>_tiffin_bookings.sql` if the migration is still unmerged, otherwise a follow-up migration; `src/modules/tiffin/job-cards.ts`; routes `src/app/api/tiffin/[outletId]/job-cards/route.ts`; Test: `tests/tiffin-job-cards.integration.test.ts`.

**Interfaces:** `app_private.tiffin_job_card(p_outlet text, p_date date, p_slot text) RETURNS jsonb` (authorized with `tiffin_can(..., 'read')`): `{ locked: boolean, cutoffAt, pendingCount, meals, prep: { combos:[{id,name,quantity}], dishes:[{label,quantity}], addons:[{label,quantity}] }, packing:[{orderNumber,customerName,combo lines,fulfillmentMode,status,notes}], route:[{areaName|null, stops:[{orderNumber,customerName,customerPhone,address,notes,amountDueMinor,paymentStatus}]}] }`. Dish totals = combo item quantity x combo quantity, summed per label. TS gates: `route` and print/export need the Ordering entitlement (same helper as the CRM: `app_private.entitlement_allowed(org,'ordering.new')`, community edition); prep and packing are Free. Bookings of status `rejected|cancelled|expired` are excluded.

- [ ] **Step 1: Write failing tests:** worked example (two bookings: Veg Thali x3 with an extra-roti add-on and a second combo x1 => prep 4 combos, dish totals per label, 3 extra rotis); cancelled/rejected excluded and reappear nowhere; pending counted and flagged; route grouped by area with a "No area" group; `locked` flips at the cutoff instant; cross-tenant and non-tiffin denied; a service/kitchen role can read but only Ordering-entitled outlets get `route`.
- [ ] **Step 2: Run** the file. Expected: FAIL.
- [ ] **Step 3: Implement** the SQL, service and route.
- [ ] **Step 4: Run** the new file, `tests/tiffin-booking.integration.test.ts`, `pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(tiffin): add job card read models`.

---

### Task 7: Dashboard job cards, print and delivery areas

**Files:** `src/app/(dashboard)/dashboard/tiffin/job-cards/{page.tsx,job-card.tsx,print.css}`, `.../areas/{page.tsx,areas-editor.tsx}`, routes `src/app/api/tiffin/[outletId]/areas/route.ts`, the SQL for area save in the Task 6 migration; Test: `tests/tiffin-job-card-ui.test.tsx`, `tests/tiffin-areas.integration.test.ts`.

**Interfaces:** A date picker (outlet-local, today by default) and lunch/dinner tabs; three views (Prep, Packing, Route) with a locked/pending banner; a print stylesheet producing a clean black-on-white sheet per view (no navigation chrome); Route and print appear only for Ordering-entitled outlets with an upgrade hint otherwise. Areas editor: add, rename, archive delivery areas (`tiffin_areas`, unique per outlet case-insensitively, max 50), plus an owner toggle for offering delivery (updates `fulfillment_modes` through the existing outlet settings path, not new SQL). Required states, a11y and honest copy as in phase 2 UI tasks; nav entry gets sub-links without changing existing nav behavior.

- [ ] **Step 1: Write failing tests:** views render the worked example; print stylesheet hides chrome (class-level assertion); entitlement gating UI; areas CRUD request bodies and validation; empty, error and loading states; keyboard and aria checks.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** the pages and area functions (authorize with `tiffin_can(..., 'write')`, audit rows, advisory lock, 3-column FKs).
- [ ] **Step 4: Run** the new files, phase 2 dashboard tests, `pnpm lint`, `pnpm typecheck`, `pnpm build`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(tiffin): add job card pages, print layout and delivery areas`.

---

### Task 8: Share links and address retention

**Files:** `<next+2>_tiffin_share_links.sql` and journal; `src/modules/tiffin/share-links.ts`; `src/app/(public-menu)/j/[token]/page.tsx`; routes under `src/app/api/tiffin/[outletId]/share-links/` and `src/app/api/public-tiffin/job/[token]/route.ts` if a JSON route is needed; worker job for the scrub; Test: `tests/tiffin-share-links.integration.test.ts`, `tests/tiffin-address-retention.integration.test.ts`.

**Interfaces:** `tiffin_share_links(id, organization_id, outlet_id, slot_id, local_date, view, token_hash, expires_at, revoked_at, created_by, created_at)` (RLS, revoked from app and worker). `app_private.tiffin_share_create/revoke/list` (write permission, Ordering entitlement, audit) and `app_private.tiffin_share_read(p_token text) RETURNS jsonb` (public, granted to `menuminute_app`): hash the presented token, require not expired and not revoked and the outlet still active/tiffin, return only the chosen view's data (`prep`: totals only; `packing`: first name and combo lines, no phone/address; `route`: stops with address and phone). The public page is `noindex`, no-store, rate limited, with identical not-found for every non-match. Address scrub: `app_private.tiffin_scrub_addresses(p_days integer)` run by a worker job through the repo's job pattern (look at `scripts/worker.ts` and `src/modules/jobs`), nulling `delivery_address`, `delivery_notes` and the order `customer_phone` only for bookings older than the constant (90 days), idempotent and audited by count.

- [ ] **Step 1: Write failing tests:** create returns the token once and only its hash is stored; read works within scope; expired, revoked, other date/slot, unknown token, flag off and inactive outlet all return the same not-found; prep view contains no personal data; route view requires the link's view; entitlement required to create; scrub nulls only old rows, is idempotent, and leaves order totals and item snapshots intact; the worker role can run the scrub and app cannot.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** the migration, service, page and worker hook; owner UI on the job card page (create link, copy, revoke, list with expiry).
- [ ] **Step 4: Run** the new files, `tests/tiffin-job-cards.integration.test.ts`, `tests/tiffin-routes.test.ts`, `pnpm build`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(tiffin): add job card share links and address retention`.

---

### Task 9: Whole-slice verification, docs and ops notes

**Files:** `docs/tiffin.md` (Implemented, rules, operator notes, pre-enable checklist), ADR 032 section in `docs/decisions.md` (record this plan's rulings), `docs/product-roadmap.md` (planned line only).

- [ ] **Step 1: Update docs:** Implemented list; the decisions above; delivery lifecycle label rule; the sales-tax limitation; the retention constant and the worker job; share-link scope; the entitlement split; checklist before enabling (live Nginx block, tax and entitlement behavior verified, retention and address handling accepted by the owner, a real-device print test, IPv6 /64 rate-limit gap, SSR size review).
- [ ] **Step 2: Run** `pnpm lint`, `pnpm typecheck`, every `tests/tiffin-*` file plus `tests/db-schema-migrations.test.ts`, `tests/demo-reset.test.ts`, `tests/onboarding-lifecycle.test.ts`, the orders/kitchen/reports/pos suites, `pnpm build`, `node scripts/security/verify-api-boundaries.mjs`, `git diff --check`, Prettier on changed Markdown. Report failures that also fail on the base separately.
- [ ] **Step 3: Inertness check:** with `TIFFIN_ENABLED` unset, grep the diff for any change to `submit_guest_order`, `orderSubmissionSchema` behavior, `pos_submit_order` and migrations before the first tiffin migration; the only shared edits expected are the orders/reports/kitchen/status surfaces from Task 2 (extend-only, restaurant behavior identical, proven by the existing suites).
- [ ] **Step 4: Push** the branch and open a draft PR filling the repository template.

---

## Self-Review

- **Spec coverage (phase 3 "booking with cutoff and cap, orders integration, the three job-card views, print and share"):** booking, cutoff and cap (Task 3), orders integration and delivery mode (Tasks 1-4), guest UI (5), three job-card views (6-7), print (7), share (8). Delivery areas and address retention (7-8). Subscriptions, customers, ledger and any owner-managed customer list remain phase 4.
- **Unverified at planning time (the implementer must read these first and report):** the exact `intake_source` rule from `app_private.order_trusted_intake_source` (migration 0043) for a tiffin booking; the Free-intake and entitlement helper names in 0079; the live sales-tax policy function names in 0107 and how to detect "enabled"; whether kitchen routing is triggered by the order insert or by the outbox consumer; how order transition guards treat `delivery` (any mode-specific terminal-state logic); whether an `orders` CHECK on `fulfillment_mode` exists; the worker job registration pattern; every place `"pickup"` is hard-coded (Task 2 step 1 produces the list); the CRM phone-normalization function.
- **Type consistency:** slot kinds, weekday convention (0 = Sunday), `TiffinQuotedLine` and money-as-strings carry over from phase 2; `FulfillmentMode` is defined once in Task 2 and consumed by Tasks 3-8.
- **Proportion:** nine tasks mirror the spec's release item; each UI task has the required states and a11y of earlier UI tasks by reference, not repeated.
