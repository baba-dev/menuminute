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
- Leave `ANDROID_PUSH_ENABLED=false` until the signed build, registration API, delivery and logout tests pass. Web and worker must use the same explicit `ANDROID_PUSH_OUTLET_IDS` allowlist, or set `ANDROID_PUSH_ENABLED=true` and `ANDROID_PUSH_ALL_OUTLETS=true` in both files with the list empty or absent for global availability. Global mode does not bypass opt-in, session or role checks.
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

## B5 authentication and shared-device boundary

- Google stays in an external Custom Tab. A same-origin bounded start request registers a short-lived random challenge with an HttpOnly SameSite Strict initiating-WebView cookie. A server-signed consent proof binds the displayed browser session to the submitted approval. One explicit browser approval consumes that attempt and produces a short-lived code bound to both proof and cookie. Redeem refuses an existing authenticated session, unverified email, expired/revoked source and MFA-enabled users; MFA continues through the existing password/TOTP flow. Source eligibility is checked again before cookie issuance. No provider token or source session cookie is transferred.
- Native authorization is memory-only, single-flight, exact origin/path, document-bound and expires in five minutes. Browser cancellation, navigation, renderer destruction and invalid return cannot silently switch accounts. Process recreation requires a fresh sign-in. The user confirms the code and account; this is not device attestation or protection against all social engineering.
- Confirmed sign-out from Account, Account Security and account switching uses one native reset: suppress stale bridge responses, cancel pending authorization/file/camera callbacks, rotate push scope, close billing/download work, revoke private file URI grants and delete temporary files, clear WebView cache/history/storage and cookies, destroy renderer and relaunch through the Play distribution boundary. Previously exported files or external browser sessions are not remotely deleted. Server session revocation must succeed before local sign-out; a network error is not proof of revocation.
- Android dashboard/KDS session continuity clears on an explicit successful null session response, not a timeout/5xx. Shared Android email login defaults Remember Me off; browser handoff issues a non-remembered Better Auth session; web browser behavior is unchanged. Native sign-out intentionally discards the old account's return destination. Android 13+ suppresses recents screenshots; older Android uses FLAG_SECURE (also blocks ordinary screenshots). Legacy shell uses full login navigation and best-effort push reset; update for full native isolation.
- Passkeys remain unsupported: no complete backend WebAuthn/Credential Manager enrollment and recovery flow exists. Do not advertise them. No biometric-only sign-in added.
- Acceptance: real Android 8–16 devices, browser cancellation and wrong-account consent, process kill, concurrent approval/redeem, MFA/email verification, sign-out/revoke while downloads/printing/billing are active, app history/recents, offline failures, new login and push registration. Verify old private content is inaccessible. Android platform storage deletion and exported files are not secure erasure guarantees; use trusted shared devices and device-level controls. Final CI and real-device evidence required.

### B5 readiness review

Baseline B5 commit b6c8d99: Android build, both API 35/36 emulator smoke checks, all four database integration shards, six production-browser shards, strict typecheck, security scans and production build passed. The required gate failed only Prettier; exact formatting diffs are corrected in the follow-up. The Android foreground session check now runs once per minute (browser renewal retains its existing four-hour schedule); a disposed component cannot apply a late null response after navigation. No network error is treated as revocation. Real browser handoff, process death, printer/download isolation and signed-device testing remain mandatory. Startup smoke loads the deployed origin and is not an end-to-end test of the candidate backend. See [B6 mobile experience plan](b6-mobile-experience-plan.md).

## B7 — Performance and resilience (first implementation slice)

B6 is still planned, not implemented. B7 starts independently on the current B5 branch. Security baseline: cross-spawn 7.0.6 upgraded to 7.1.0 using exact npm metadata for GHSA-ghv9-86vm-4v8m; no advisory waiver. API 35 emulator previously failed strict destination detection with no Java crash; the root cause is not confirmed. B7 adds bounded initial launch, timing diagnostics, one native download at a time with cache/transfer limits, pending push registration timeout, abortable session checks, bounded KDS reads and online recovery, and offline POS checkout guards. No automatic replay of mutations. Final CI, native behavior and performance measurements remain required. See [B7 acceptance plan](b7-resilience-plan.md).
