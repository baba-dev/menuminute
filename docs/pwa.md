# Progressive Web App contract

Implemented for issue #238. This is source behavior, not evidence of a production deployment or an
app-store release.

## Phase A — safety boundary

The service worker is deliberately an anonymous public-read cache, not a general application cache.
Its baseline handles same-origin `GET` requests only:

- network-first public marketing pages;
- cache-first immutable `/_next/static/`, `/brand/` and `/assets/` files, with bounded entry counts.

Public menu documents and APIs are network-only until the outlet passes the phase F-G server gate
described below. An enrolled menu gets an exact page/API snapshot; public media is cached only when
requested from an enrolled menu client.

Everything else remains browser-default network-only behavior. In particular, the worker does not
intercept authenticated dashboards, context, orders, carts, checkout, kitchen, admin or assistant
APIs; non-GET requests; range requests; cross-origin requests; or responses varied by Cookie or
Authorization. There is no Background Sync listener and no mutation queue. An offline order cannot
be submitted or replayed.

Online `404` and `410` enrolled page/API responses remove the matching enrollment and cached
snapshot and are returned directly. They are never replaced by stale data. Network failure can
return a previous enrolled response, which the guest notice labels as potentially stale.

## Phase B — install assets

`src/app/manifest.ts` owns the standalone manifest. Its start URL is `/open`, a server-only, network-only merchant entry (formerly `/app`) that redirects a signed-out user to `/login?next=%2Fopen`, an existing merchant to `/dashboard`, and a signed-in user without an outlet to `/start`. This does not alter public menu/QR entry points or offline cache policy. Install PNGs are deterministic exports of the
approved `public/brand/icons/icon-master.svg`. The maskable and Apple icons use an opaque brand-orange
background; the maskable mark is inset inside the safe zone. The SVG favicon remains the browser-tab
asset and is not advertised as the install icon.

## Phase C — worker lifecycle

`public/sw.js` owns cache policy v2. The worker installs without taking over an existing worker, so an
update cannot discard an in-progress form. Activation deletes only older cache names beginning with
`menuminute-pwa-`; it never clears unrelated origin storage. The script is served with `no-store`,
`updateViaCache: "none"` and root scope so browsers check the current worker code.

Cache limits are 24 public marketing documents, 50 enrolled guest pages/APIs, 160 enrolled guest
media responses and 96 static assets. Cache Storage is an availability convenience, not an
authorization source or durable record.

## Phase D — install, offline and update UX

The root layout mounts `PwaLifecycle`:

- Chromium-style `beforeinstallprompt` is exposed through an accessible optional prompt;
- iOS Safari receives Share → Add to Home Screen guidance;
- dismissal is remembered for 30 days;
- every route announces offline state and that live actions/ordering are unavailable;
- a waiting worker asks before reload, warning that unsaved form state may be lost.

The `/offline` route is precached as the last-resort document. Previously opened public menus can
render from cache only after phase F enrollment; private routes and actions fail normally without
connectivity.

## Phase E — evidence and rollback

`tests/pwa.test.ts` validates manifest/icon dimensions, worker headers, allow/deny routing, response
privacy and the absence of Background Sync. `tests/pwa-lifecycle.test.tsx` covers install and offline
UI. `tests/e2e/pwa.spec.ts` verifies the production manifest/worker and an offline browser where a
cached public menu works while private reads and POST mutations fail.

Rollback is two-step: first ship a replacement worker that unregisters itself and deletes only
`menuminute-pwa-*` caches, then remove registration code in a later release. Removing the script
without a decommission worker can strand the last installed worker in existing browsers. Database,
Redis, order, media-source and deployment migrations are not involved.

## Phase F — outlet-gated guest offline viewing

The server renders `GuestOfflineCoordinator` on every public menu, but it enrolls a snapshot only
when both `PWA_OPERATIONAL_ENABLED=true` and the menu's exact outlet ID is present in the bounded
`PWA_OPERATIONAL_OUTLET_IDS` allowlist. The worker accepts enrollment only from the matching
same-origin menu client, with matching page/API tokens and independently validated optional `lang`
queries. This permits a requested unavailable language to use the server's canonical fallback.

An enrolled guest sees the last successful sync time. Offline mode clearly says that prices and
availability may have changed and that ordering is paused. `CartDrawer` also blocks submission
before it writes a recovery attempt or sends a request whenever the browser reports offline. There
is still no mutation queue, Background Sync or automatic replay.

Removing an outlet from the allowlist sends a removal message on its next online public-menu render.
An already offline device may retain its explicitly stale snapshot until it next reconnects; it
cannot order from that snapshot.

## Phase G — POS and Kitchen operational safety

The rollout gate adds client safety behavior only after existing product authority has succeeded:

- POS requires its existing outlet setting to be enabled;
- Kitchen requires its existing primary operational workspace check;
- normal authentication, outlet scope, permission and entitlement checks remain unchanged.

Private pages and APIs remain network-only. A connectivity loss places an enrolled POS or Kitchen
screen behind a blocking safety pause and releases any Screen Wake Lock. Reconnection does not
silently resume: the operator must choose **Reload and sync** so the server revalidates current
outlet state. In an installed standalone display, an operator may explicitly request a Screen Wake
Lock; it is released when the page hides, goes offline, or unmounts, and denial is non-fatal.

## Guest order notifications (migration 0105)

A diner can opt in, per order, to an empty-payload push when that order's status becomes accepted,
preparing, ready, rejected or cancelled. It reuses the staff push gate (`PWA_PUSH_ENABLED`, the exact
`PWA_PUSH_OUTLET_IDS` allowlist and the VAPID keys) and the same worker lane.

- **Subscribe:** `POST /api/public-orders/{id}/push` with the order's tracking token; endpoints must be a
  known push service. One subscription row per order and device (at most three devices), expiring after
  24 hours and cascading away with the order. Never created for the demo tenant or a finished order.
- **Capture and delivery:** a trigger on `order_status_events` queues a delivery per subscribed device
  and swallows its own errors so it can never abort an order transaction. The worker leases one endpoint at
  a time through `guest_push_claim` / `guest_push_finish` and has no table privileges.
- **Service worker:** the message is empty. A same-origin order link is stored in origin-private Cache
  Storage (`menuminute-guest-push`, 12-hour validity) when the diner opts in; a push becomes a diner
  notification only while that link is present and valid, and a click opens only a link that matches the
  strict `/m/<token>/orders/<id>?trackingToken=<token>` pattern, otherwise the staff destination.
- **Limits:** iPhone needs the site added to the Home Screen; a device that is both a staff and a diner
  device shows the diner notification while its link is fresh (it is cleared when the order finishes).
- **Rollback:** turn `PWA_PUSH_ENABLED` off or remove the outlet from the allowlist; nothing is sent and
  unsubscribe keeps working.

## All-outlet mode (migration 0113)

`PWA_OPERATIONAL_ALL_OUTLETS=true` and `PWA_PUSH_ALL_OUTLETS=true` (each requires its master switch;
push also requires the VAPID keys) replace the exact-ID allowlists with every outlet. Both default to
`false`. Push claims use the sentinel `ARRAY['*']` in `pwa_push_claim` / `guest_push_claim`; the live
session, membership, grant and demo-tenant re-checks are unchanged, and devices still opt in manually.
Web and worker must carry the same values, so restart both after changing them. The `/admin/features`
page reports "Configured" for all-outlet mode, which is **not** device acceptance (#249). Rollback: set
the flag to `false` (or the master switch off) and restart web and worker.

## Activation and rollback

1. Deploy with `PWA_OPERATIONAL_ENABLED=false`; this also replaces v1 caches with the safer v2
   namespace.
2. Stage one or more reviewed outlet IDs in `PWA_OPERATIONAL_OUTLET_IDS` while the master gate stays
   false.
3. Confirm outlet publication, POS/Kitchen activation and assignments independently.
4. Set the master gate true and verify guest sync timestamp, offline read-only messaging, blocked
   ordering, and POS/Kitchen disconnect/reload behavior at each enrolled outlet.
5. Expand the allowlist gradually, up to the validated 50-ID bound.

For operational rollback, set the master gate false first. The next online render removes each guest
snapshot and stops rendering the POS/Kitchen enhancement. Keep the worker deployed because phases
A-E and safe cache cleanup still depend on it. No database migration is required.

## Android app promotion and `/app` guide

- `/app` is now the public, indexable install guide (Android via Google Play; PWA steps for
  iOS/Mac/Windows/Linux). The merchant entry moved to `/open`; the manifest `start_url`,
  `/api/app/launch` and the Android sign-in fallback all target it. Installs created before the
  move still launch `/app`: `InstalledAppRedirect` forwards standalone/TWA/WebView clients to `/open`.
- The manifest declares `related_applications` (Play, `com.bababuilds.menuminute`) with
  `prefer_related_applications: true`. In addition, `PwaLifecycle` intercepts `beforeinstallprompt`
  on Android browsers and offers the Play listing instead of the PWA install. Desktop and iOS keep
  the PWA path. Constants live in `src/lib/pwa/play-store.ts`.
- `AppPromoPopup` (homepage only) appears after 25 s on the page (time only; a scroll trigger interrupted
  homepage e2e specs), never inside an installed client, under WebDriver automation, or while
  another dialog / the install card is open, and is snoozed for 30 days (shared
  with the install prompt's dismissal key). It makes no claim about closed-app push notifications,
  which the Android WebView does not yet provide.
- The homepage also carries a static `GetTheApp` section (before the footer) pointing owners to the
  Google Play listing (`PLAY_STORE_URL`, with a server-generated QR code for desktop visitors) and to the
  web-app (PWA) steps at `/app#web-app`. It is server-rendered, adds no install-prompt logic and, like the
  rest of the page, makes no claim about closed-app push notifications.
