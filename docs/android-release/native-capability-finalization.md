# PR B — Android native capability parity

Base: merged PR A (WebView). Preserve the existing Next.js frontend, Android package and upload identity.

## Workstream gates

- B1: versioned, additive native protocol; absent/old bridge and unknown flags fail closed. Capability flags describe implementation/hardware, not permission or server authorization.
- B2: opt-in native alerts; reuse canonical outbox, reauthorize session, organization, outlet and station at delivery; worker-only FCM credentials; no guest PII; retain VAPID.
- B3: native BLE using the existing server-authorized ESC/POS bytes; explicit printer selection, serialized bounded transfers, uncertain partial output, never auto-reprint.
- B4: persist checkout attribution before Play opens; RTDN-first recovery must verify Google state and resolve an exact stable binding. No guessed legacy attribution.
- B5: browser return, account switching, logout and MFA; passkeys only if existing backend supports them.
- B6/B7: responsive mobile polish, diagnostics without secrets, lifecycle and KDS endurance; no offline financial mutation replay.
- B8: mandatory CI, real Android devices, physical printers, license-tester purchases, privacy and Data Safety sign-off. No production approval until these gates pass.

## Rollout

Additive migrations first; keep native alerts disabled until credentials and real-device validation. Maintain compatibility with PR A clients. Use the same Play listing, signing pipeline and version sequence. Verify via Play Internal Testing before closed-track promotion.

This is an implementation draft, not production evidence.

## Initial implementation evidence

- Native bridge v2: capability handshake and old-client fallback implemented; native push/BLE/passkey flags stay false until their transports are implemented.
- Migration 0126: persistent Play checkout attribution, exact catalog matching and RTDN-first registration through the restricted billing role. Unmapped older purchases retain explicit owner restore only. A deleted original initiator without a subsequent checkout requires operator review. This mapping is not a full checkout reservation or duplicate-payment prevention system.
- Migration 0127: Android installation/session binding, subscription preferences, canonical outbox trigger, worker-only delivery leases with live role/station checks and cleanup. No FCM sender, client registration API, SDK configuration or notification UI yet. No production feature is enabled.
- Automated tests have been added, but not yet verified. Physical-device acceptance remains mandatory.

## FCM pilot setup

- In Firebase add the existing Android package `com.bababuilds.menuminute`; enable Cloud Messaging HTTP v1.
- Configure public Android values in the protected `android-play-internal` GitHub environment variables: `MM_FCM_APP_ID`, `MM_FCM_SENDER_ID`, `MM_FCM_API_KEY`, `MM_FCM_PROJECT_ID`. All four or none. Without them, the native capability reports unavailable.
- Use a dedicated messaging service account in the worker only; grant only the permission needed to send FCM messages. Set `FCM_PROJECT_ID` and `FCM_SERVICE_ACCOUNT_JSON` in the worker environment.
- Leave `ANDROID_PUSH_ENABLED=false` until the signed build, registration API, delivery and logout tests pass. Web and worker must use the same explicit `ANDROID_PUSH_OUTLET_IDS` allowlist.
- FCM auto-init is disabled; the client requests Android permission and retrieves a registration token only on opt-in or authorized foreground refresh. No analytics SDK is added.
- Native alerts open an opaque delivery landing page; the server checks the original live session, membership, preferences and station access again, then the operator explicitly opens the authorized outlet's Orders or Kitchen workspace through the existing context API. No direct order detail or arbitrary URL is in the push payload. Exact order-detail routing is not required for generic queue alerts. Real-device notification tests remain a release gate. Firebase delivery is best effort.

## B3 native printing implementation

A unified native printer selector and serialized transfer manager now provide Classic, BLE and USB, using the existing server-authorized receipt bytes. Explicit selection, contextual permissions, bounded scanning, MTU-safe chunks, one-attempt receipt lifecycle and no automatic replay are enforced. Device & App opens the same selector for test pages. See [print-bridge.md](print-bridge.md) for limitations and hardware acceptance. Physical printer testing is still mandatory; no vendor compatibility is certified.

## B4 checkout and recovery (implementation in progress)

- Migration 0128 adds an organization-wide durable checkout reservation under the same organization lock used by Razorpay. Known registered/pending/conflict/hold purchases block repeat checkout; explicit cancellation releases only the initiating owner's matching attempt. An ambiguous callback is not cancellation.
- The native client queries owned subscriptions before opening Play, forwards both pending and purchased tokens, and verifies callbacks against the expected SKU and obfuscated account. Play is still authoritative; no local acknowledgement or entitlement.
- Localized monthly base-plan price is queried from ProductDetails and validated. Unsupported clients fall back to “See Google Play,” not INR web pricing. This is an offer price, not proof of the amount of an existing renewal.
- Migration 0129 adds isolated leases for scheduled known-token recovery. Run `pnpm exec tsx scripts/play-reconcile.ts` every five minutes in a restricted billing-capable service with existing Play and billing credentials; do not grant the normal worker role access to purchase tokens. This command is not yet installed or scheduled on the VPS. RTDN remains the primary recovery path for unknown tokens.
- An unresolved checkout does not expire automatically. Explicit sheet cancellation or confirmed pre-launch failure may release the exact attempt; uncertain outcomes require restore or operator review. External/provider races still cannot guarantee zero duplicate charges. The existing conflict ledger prevents double entitlement; operators must resolve verified conflicting charges with Google Play. No automatic refunds are introduced. Keep Play billing disabled until license-tester scenarios pass.

- Acknowledgement now records a monotonic fact without replaying a stale entitlement snapshot. The Play checkout checks the restricted writer before opening the sheet. Unverified registered rows are visible to owners as pending. Final CI, cross-provider timing tests, Play license tests and operational scheduling are required.

## B4 financial-integrity audit

- Every new purchase has a stable organization account binding plus a unique non-PII checkout profile identifier. History survives cancellation. Older clients can restore but must update for new checkout.
- Per-token PostgreSQL session advisory locks serialize provider reads and writes; direct/session connections required, not transaction pooling. Only the restricted billing role can bind verified tokens.
- Authenticated voided order IDs survive restore/sweep and cannot re-grant the same refunded order. Conflicting purchases require operator review.
- Final CI and actual provider testing remain mandatory. No production changes.

- Additional release safety: no overlapping full-price Play upgrades; existing verified upgrades remain recoverable. Unknown Razorpay creation outcomes do not expire into another checkout. Same-product related tokens can recover from a verified predecessor when explicit new attribution is absent. Exact latest-order void evidence revokes access even if the following provider read fails. See [commerce incident runbook](play-commerce-incident-runbook.md).
