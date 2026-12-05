# Tiffin and home-chef hub

Status document for the Tiffin & Home-Chef Hub. Design: [approved spec](superpowers/specs/2026-11-21-tiffin-home-chef-hub-design.md).
Decision: ADR 032 in [decisions](decisions.md). Roadmap context: [product roadmap](product-roadmap.md).

Nothing in this document is deployed. Merging is not deployment; production follows the
[production runbook](production-runbook.md).

## Implemented

Phases 1 to 4 exist in the codebase behind `TIFFIN_ENABLED` (default false). Nothing is deployed and the feature is not
generally available. Merging is not deployment.

### Phase 1: foundations

- Migration 0114: `outlet_type_valid` widened to allow `tiffin`, plus nine RLS-locked `tiffin_*` tables
  (slots, combos with items and add-ons, week menus, date overrides, areas). Direct access is revoked from
  `menuminute_app` and `menuminute_worker`.
- The `TIFFIN_ENABLED` flag and `src/modules/tiffin/contracts.ts` (input schemas, `tiffinEnabled()`).
- A server-gated, pickup-only `tiffin` outlet type: with the flag off, every path that sets an outlet type to
  `tiffin` is rejected ("Tiffin outlets are not available yet"); an outlet that is already `tiffin` stays editable.
  The onboarding, quick-menu, settings and organization forms offer the type only when the flag is on.

### Phase 2: weekly menus, combos, public view, date overrides, quote

- **Pricing and contracts:** `src/modules/tiffin/pricing.ts` (checked integer money, no client prices) and the phase 2
  input schemas in `src/modules/tiffin/contracts.ts`.
- **Migration 0116 (authoring):** guarded `SECURITY DEFINER` authoring functions for slots, combos (with items and
  add-ons), week menus and date overrides, audit rows for every edit, the currency guard trigger
  (`BEFORE UPDATE OF currency ON restaurants`, refusing a change while a non-archived combo has another currency)
  and the 200 non-archived combos per outlet bound. `tiffin_can` fails closed on any mode other than `read`/`write`.
- **Migration 0117 (public read):** `tiffin_public_week` and `tiffin_public_offer`, plus owner-only clock-injected
  test-support variants (`tiffin_public_week_at`, `tiffin_public_offer_at`) that the app and worker roles cannot execute.
  The public week JSON is `{outlet, today, combos, days}`: `combos` maps each offered combo id to the combo (embedded
  once), and each day's `slots.lunch`/`slots.dinner` carries `kind`, `startMinute`, `endMinute`, `open`, `closed` and the
  ordered `comboIds`. Disabled slots are absent. Prices are decimal strings of minor units. The SQL accepts 1–14 days;
  the public route (`?days=`) accepts 1–7 and answers 422 above that.
- **Service and routes:** `src/modules/tiffin/service.ts`. Authoring routes live under `/api/tiffin/[outletId]/...`
  (session and outlet scope checked in the service). Public routes live under `/api/public-tiffin/[publicMenuId]/...`:
  the public week (GET) and the quote (POST). With the flag off or malformed, every tiffin route answers a plain 404.
- **Rate limits** (`src/modules/tiffin/rate-limit.ts`, Redis, fail closed with 503, 60 second windows; runs before the body is read):
  per verified source `TIFFIN_SOURCE_LIMIT` week 60, quote 30; per source and token `TIFFIN_SOURCE_TOKEN_LIMIT`
  week 40, quote 20; per token across sources `TIFFIN_TOKEN_LIMIT` 2000; global `TIFFIN_GLOBAL_LIMIT` week 3000,
  quote 1500. The global cap is the PostgreSQL protection; the token cap only bounds key growth.
- **Dashboard:** `/dashboard/tiffin` pages for combos and the weekly menu (week grid, slot settings, date overrides),
  with a navigation entry shown only for tiffin outlets while the flag is on.
- **Public weekly menu:** `/m/<publicMenuId>/week` (`src/components/tiffin/public-week.tsx`). For a tiffin outlet with
  the flag on, `/m/<publicMenuId>` redirects to the week page (the redirect drops `?lang`). The page says
  "Booking opens soon"; there is no booking.
- **Quote:** a pre-tax, server-priced command (`POST /api/public-tiffin/[publicMenuId]/quote`). It has no customer
  quote UI and creates no order.

### Rules decided in phase 2

- Edits take effect immediately and are audited. Last write wins per outlet (advisory lock).
- A date override replaces that day's menu; a closed override means nothing is offered that day.
- Weekday convention: 0 = Sunday.
- Archived combos are never offered or quoted and keep their stored currency. Restoring a combo does not bring it
  back into a week cell or override that was saved while it was archived: saving a cell or override replaces its
  whole list and drops links to archived combos.
- The combo currency is set by the server from the outlet. A currency change is blocked while a non-archived combo
  has a different currency.
- 200 non-archived combos per outlet is an abuse bound, not a plan limit.
- Cutoff and capacity are editable and, from phase 3, enforced by booking.
- `tiffin_public_offer` returns an empty combo list for a valid tiffin token when nothing is offered, and for an
  out-of-window date, whereas `tiffin_public_week` returns NULL out of window. Both return NULL for an invalid token
  or non-tiffin outlet.

### Phase 3: booking, delivery, job cards, share links

- **Delivery mode (migration 0118):** `delivery` joins `fulfillment_valid`; a new CHECK `delivery_only_tiffin` keeps it to
  tiffin outlets, and the mode lists in `transition_order` and `reports_kitchen_snapshot` are extended (mode lists only).
  A trigger (0119) refuses any `delivery` order that is not created by `tiffin_book`; the marker is bound to the order id.
  A delivery order follows the pickup lifecycle: its labels read "Ready for delivery" and "Delivered".
- **Booking (migration 0119):** `tiffin_bookings` (address, notes, area, slot, date, cutoff) and
  `app_private.tiffin_book(token, payload)`, which creates a real order through the order tables (it does not redefine
  `submit_guest_order`), is idempotent per client key with a server-computed canonical request hash, enforces the
  per-slot cutoff (DST-correct, evaluated under the slot-day lock) and the optional meal cap, and re-prices on the
  server (a stale quote answers 409 `TIFFIN_QUOTE_CHANGED`). Capacity counts live (non-rejected, non-cancelled,
  non-expired) orders. Free-plan intake limits apply as for guest orders. Bookings are refused while live sales tax is
  enabled for the outlet (fail closed, 409 `TIFFIN_BOOKING_UNAVAILABLE`) until tax is modelled for tiffin.
- **Public booking route:** `POST /api/public-tiffin/[publicMenuId]/book` (origin, content type, bounded body, verified
  edge source, fail-closed Redis limits: source 10, source+token 6, token 300, global 600 per minute). Every
  `tiffin_book` error maps to a stable code; no database text, address or phone is returned. Tracking uses the existing
  guest tracking path, which carries no address or phone.
- **Guest booking UI** on `/m/<publicMenuId>/week` (migration 0120 supplies fulfillment modes, delivery areas, cutoff and
  sold-out per slot, with no counts). Phone numbers must be entered with a country code. Retrying after a network
  failure reuses the idempotency key; a changed cart gets a new one; a changed price requires re-confirmation.
- **Job cards (migration 0121):** `tiffin_job_card` returns prep totals, a packing list and a delivery route list for an
  outlet-local date and slot. The route (phone, address, notes) is built inside PostgreSQL only for an outlet with the
  Ordering entitlement and a caller who can read orders; prep and packing stay on the Free plan. Rejected, cancelled
  and expired orders are excluded; pending orders are counted and flagged. Combo counts and add-ons come from the
  booked order; dish totals use the combo's current items, so `prepStale` warns when a combo was edited after a booking
  and each packing line shows the booked summary. Packing and route list at most 500 bookings (`truncated`).
- **Dashboard (migration 0122):** `/dashboard/tiffin/job-cards` (date, lunch/dinner, Prep/Packing/Route, print layout
  that hides workspace chrome) and `/dashboard/tiffin/areas` (add, rename, remove delivery areas; at most 50;
  removing keeps existing bookings' addresses and shows them under "No area"). Delivery is switched on in outlet
  settings and offered to guests only while at least one area exists.
- **Share links (migration 0123):** revocable read-only links to one view (`/j/<token>`, noindex, no-store, rate
  limited). Only a SHA-256 hash is stored; the token is shown once. A link expires six hours after the slot ends and
  needs the Ordering entitlement to create and to read. Prep shows totals only, packing shows first names and combo
  lines without notes, route shows stops with address and phone.
- **Address retention:** the worker runs `tiffin_scrub_addresses(90)` at start and every six hours. It nulls delivery
  address, delivery notes and the order's customer phone for bookings more than 90 days past their meal date, keeps
  totals, order numbers, item snapshots and customer names, is idempotent and audits counts only.

### Rules decided in phase 3

- Delivery has no live tracking, rider features or delivery-time promises; copy refers only to the slot window.
- Payment is arranged with the owner outside the app; the job card shows what the order total still owes (paid orders
  show "Paid"). The prepaid ledger is phase 4.
- The Ordering entitlement gates the route view, printing and share links; roles without `orders.read` never get the
  route. The entitlement helper is `ordering.new` (the CRM also accepts `kitchen.new`; parity is an open owner decision).
- Server prices are authoritative; there is no hidden quantity cap.

### Phase 4: customers, ledger, subscriptions

- **Customers and ledger (migration 0124):** `tiffin_customers` (name, E.164 phone, optional area and address, status
  active|archived|erased, hashed private-link token) and the append-only `tiffin_ledger_entries`. A database trigger
  rejects UPDATE, DELETE and TRUNCATE for every role; an entry is reversed at most once; the balance is always the sum
  of entries. Entries carry a fixed reason code and no free text, so a row can never hold personal data. Erasing a
  customer clears name, phone, address, notes and the link hash in place and keeps ledger amounts. The ledger is a
  record the owner keeps, not an invoice, a tax document or a payment, and a low balance never stops a meal.
- **Subscriptions (migration 0125):** a weekday pattern per slot for one combo with add-ons and a quantity, pickup or
  delivery (delivery uses the customer's area and address), start and optional end date, pause and end. Skips are per
  date. Editing, pausing or ending releases upcoming booked meals before their cutoff.
- **Materializer:** `app_private.tiffin_materialize` (worker only) books each due meal up to 7 days ahead, every 15
  minutes, in its own sub-transaction: an ACCEPTED order, the booking (linked to the customer and subscription) and the
  meal deduction commit together or not at all; one row per subscription and date makes it idempotent across overlap,
  restarts and concurrent runs. Price is the live combo price at booking time. It books nothing (and only counts the
  reason) for a closed, sold-out or not-offered day, a missing delivery address, live sales tax, an inactive outlet or
  a missing Ordering plan. A skip or pause before the cutoff cancels the order and writes one reversal of the
  deduction; a skip after the cutoff is refused.
- **Subscriber private link:** `/s/<token>` (noindex, no-store, referrer-less, rate limited, identical not-found for
  every non-match) with `GET/POST /api/public-tiffin/subscriber/<token>`. It shows the subscriber's own plans, upcoming
  meals and balance as recorded by the outlet, and lets them skip, restore, pause and resume until each cutoff. No
  phone, address, ledger entries or other customers are exposed.
- **Owner pages:** `/dashboard/tiffin/customers` (list, add/edit, archive, erase, private link shown once, ledger with
  payment recording and reversal, a banner for subscribers who owe) and `/dashboard/tiffin/subscriptions`.

### Public demo

A sample Tiffin kitchen is available from `/demo` (ADR 033, [demo runbook](demo.md)). It covers menus, booking, job
cards, delivery areas and share links; subscribers and the ledger are not in the demo.
Migration 0131 re-dates the restored demo combos before the seeded bookings so the job card does not show the
"combo edited after booking" warning on untouched sample data.

### Rules decided in phase 4

- Ordering entitlement is required to create customers, ledger entries and subscriptions and for any meal to be
  booked; reading stays possible after a lapse. Materialization stops (fail closed) without it.
- Subscription orders are created `accepted` (the owner agreed to the plan) so they are not left to expire; they do
  not trigger Kitchen Pro routing, which fires on a status change, so tiffin outlets use job cards for subscription
  meals.
- Subscription bookings are not capped by the Free monthly order limit because subscriptions need the Ordering plan.
- A skipped meal before the cutoff credits the balance (one reversal per skip); the balance may go negative.
- `tiffin_book`/`tiffin_book_at` were deliberately not refactored: the materializer repeats the order-write segment so
  guest booking stays byte-for-byte unchanged. The two must be kept in step when order creation changes.
- Not built in this phase (recorded, not hidden): the "Balance owed" flag on job-card packing and route rows, and a
  separate dues page (dues are a banner on the subscribers page and `GET .../customers?dues`). Account deletion is a
  manual support-desk process, so erasing a customer is an owner action; ledger amounts stay for statutory retention.

## Before enabling TIFFIN_ENABLED

Every item must be done, or explicitly accepted by the owner, before the flag is turned on in production:

- [ ] The live Nginx `location /api/public-tiffin` block is added (see the operator note below; do not copy it from
      anywhere else).
- [ ] The IPv6 /64 source-aggregation gap in the public rate limits is resolved or accepted. It multiplies any
      public-payload concern, because one /64 supplies unlimited sources.
- [ ] The public payload and SSR size are reviewed. The public week embeds each combo once and the route caps days at
      7; still measure the SSR HTML size of a maximal week (200 combos with maximum text) on `/m/<publicMenuId>/week`.
- [ ] `scripts/security/verify-live-edge.mjs` is updated, only **after** the live host has the new location block.
- [ ] A fresh verified off-host backup exists and migrations 0116/0117 shipped through the helper v7 path.
- [ ] The owner has decided whether combos count against the Free plan's dish cap.
- [ ] Migrations 0118 to 0123 also shipped through the helper v7 path after a fresh verified backup; 0118 takes a brief
      lock on `orders` while its CHECK is replaced.
- [ ] Sales tax: an outlet with live sales tax enabled cannot take bookings; confirm this is acceptable for launch outlets
      or model tax for tiffin first.
- [ ] The Ordering entitlement split (route, print, share links) and the `kitchen.new` parity question are accepted.
- [ ] The 90-day address and phone retention is accepted by the owner; the first worker scrub run is observed in the
      logs after enabling.
- [ ] A real-device print test of the job card sheets (phone and desktop browsers) is done.
- [ ] Migrations 0124 and 0125 shipped through the helper v7 path after a fresh verified backup; the worker image
      running `tiffin_materialize` is the same release as the web (the first tick is logged as `tiffin.materialize`).
- [ ] The owner has accepted that subscription meals are priced when booked (a combo price change changes future
      deductions) and that subscription orders skip Kitchen Pro auto-routing.
- [ ] A real-device test of `/s/<token>` (skip, restore, pause) and of a materialization run on a staging outlet.
- [ ] Share-link and subscriber pages (`/j/<token>`, `/s/<token>`) rely on the proxy's `x-real-ip` for their rate limit; confirm the live Nginx sets it
      for that location.

## Operator notes

- **Keep `TIFFIN_ENABLED` off in production until the checklist above is complete.** Booking, job cards and share
  links now exist, but with the flag on the onboarding tile still promises "meal boxes for subscribers"
  (`src/components/onboarding/wizard-steps/step-identity.tsx`) and subscriptions are phase 4.
- **Live Nginx needs a new block before the flag is ever turned on.** Without
  `location /api/public-tiffin`, both public routes answer 503 because `verifiedOrderSource` cannot attest the
  client. This is an operator action done outside the repository: add the block inside the
  `food.bababuilds.com` server block next to `/api/public-orders` (plain prefix, not `^~`), run `nginx -t`, reload,
  and capture ERP HTTP 200 before and after. The reviewed example is in `infra/nginx/menuminute.conf.example`.

  ```nginx
  location /api/public-tiffin {
      include /etc/menuminute/nginx-order-edge-secret.conf;
      proxy_pass http://127.0.0.1:3100;
      proxy_http_version 1.1;
      proxy_set_header Host $host;
      proxy_set_header X-Forwarded-Proto $scheme;
      proxy_set_header X-Forwarded-For $remote_addr;
      proxy_set_header X-Real-IP $remote_addr;
      proxy_set_header X-MenuMinute-Client-IP $remote_addr;
      proxy_set_header X-MenuMinute-Edge-Key $menuminute_edge_secret;
      proxy_read_timeout 30s;
      client_max_body_size 16k;
      proxy_hide_header Cache-Control;
      add_header Cache-Control "private, no-store" always;
  }
  ```

  `scripts/security/verify-live-edge.mjs` was intentionally not changed; add the new prefix there only once the live
  host has the block. `scripts/security/verify-api-boundaries.mjs` checks the example config.

- Migration 0114's CHECK swap takes an ACCESS EXCLUSIVE lock on `restaurants` and validates the whole table
  (harmless at current size). Ship it through the helper v7 path after a fresh verified backup. The rollback
  order is in the migration 0114 header.
- Migrations 0124 and 0125 (phase 4) add tables and functions only; rollback order is in each header, and ledger rows
  cannot be removed while the table exists by design.
- Migrations 0118 to 0123 (phase 3): 0118 replaces the `fulfillment_valid` CHECK and redefines two mode lists, 0119 adds
  `tiffin_bookings` and the booking function, 0120 and 0121 redefine/add read functions, 0122 adds area commands and
  0123 adds the share-link table and the retention function (granted to `menuminute_worker` only). Rollback order is in
  each migration header; the address scrub is not reversible by design.
- Migrations 0116 and 0117 are additive. Ship them through the helper v7 path after a fresh verified backup.
  Rollback: drop the two migrations' functions and the currency trigger; data stays in the phase 1 tables, which
  roll back per the 0114 header. 0117 includes owner-only test-support functions (`tiffin_public_week_at`,
  `tiffin_public_offer_at`) that the app and worker roles cannot execute.
- Follow-up, not fixed: the public rate limits key on the exact source address, so an IPv6 /64 supplies unlimited
  sources. The orders limiter has the same gap; aggregating by /64 is a recorded follow-up.

## Obligations for phases 2 and 3

- **Enforced by migration 0116:** a combo's currency equals the outlet's `restaurants.currency` (set by the server,
  guarded by a trigger), and the "Explicit repricing required" guard also covers `tiffin_combos`.
- The database provisioning functions (migrations 0029/0056/0075) pass `request_input->>'outletType'` straight into
  the outlet row, and `outlet_type_valid` now accepts `tiffin`. The application-layer gate
  (`assertOutletTypeAllowed` and the pickup-only check) is therefore the only guard and must stay airtight for
  every new path that can create or change an outlet type.
- **Owner decision open:** whether combos count against the Free plan's 20-dish cap. Not implemented; the
  200-combo bound is not a plan limit.

## Planned phases 1–4

1. **Contracts and foundations (implemented):** ADR, outlet type `tiffin` behind `TIFFIN_ENABLED`, schema for plans, combos and slots, with executable rollback. `TIFFIN_ENABLED` defaults to false, so tiffin outlets are unreachable in production until it is enabled.
2. **Weekly menu and combos (implemented, behind the flag):** authoring, quotes, public view, date overrides.
3. **Day booking and job cards (implemented, behind the flag):** booking with cutoff and cap, orders integration (delivery mode and order-to-slot link), the three job-card views, print, share links and address retention.
4. **Customers, ledger and subscriptions (implemented, behind the flag):** owner-managed list, private link, append-only ledger, materialization job, skips, pauses and dues.

### Why delivery mode and the slot link are in phase 3

The spec listed a delivery fulfillment mode and an order-to-slot link in phase 1. Orders are created
inside the SQL function `app_private.submit_guest_order` (redefined in migration 0107), which validates
the mode against `restaurants.fulfillment_modes`; the CHECK `fulfillment_valid` allows only `dine_in`
and `pickup`. Adding either earlier would not be honoured by order creation. Phase 3, where booking
creates orders, changes the function and the constraint in the same migration.

## Rules

- The ledger is a record of what the owner tracks. It is not an invoice, a tax document or a payment.
- Money is never moved by the app: the ledger records payments received outside the app.
- Customer addresses are private customer data: scoped to the outlet, never public, never in logs.
- Entitlements and outlet scope are checked in services, never in the UI.
- Each phase ships only after the previous one passes its acceptance evidence.
