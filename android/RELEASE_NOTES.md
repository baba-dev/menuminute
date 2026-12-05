# MenuMinute Android — WebView B4–B8 candidate release notes

**Status: internal QA candidate; not a published Google Play release.** The package remains \`com.bababuilds.menuminute\`, targeting Android API 36 with minimum API 26. Do not imply it is production accepted.

## What has changed

- The old Chrome Trusted Web Activity launcher has been replaced with the first-party HTTPS Android WebView, with native Back handling, theme/system bars, edge-to-edge/IME integration, protected auth handoff, camera/gallery/download support and explicit recovery screens.
- Google sign-in uses an external browser with one-time consent, while the WebView retains its own cookie/session boundary. Existing email-password, verification and TOTP remain supported through server-owned auth; shared-device logout clears native private state.
- Play Billing uses a native client and server-owned subscription verification, idempotency and restricted financial ledger. Pending and unknown purchase outcomes never grant access locally or trigger automatic repeat purchases.
- Native Bluetooth Classic, BLE and USB receipt tools remain opt-in; busy/interrupted print output is uncertain and never auto-reprinted. A physical printer compatibility claim requires real device/model evidence.
- POS unknown-order submissions can be checked by original key through a scoped read-only ledger lookup; a second sale is blocked while in-memory recovery is pending. Kitchen rejects malformed/stale data and prevents new commands during recovery.
- B7 adds bounded single-flight reads and one-attempt mutation timeouts, private anonymous native startup timing markers, and an isolated eight-hour telemetry sampler with non-certifying summary.
- B8 adds release-source, merged APK permission and privacy checks, signed-artifact provenance requirements, protected exact-run internal-draft approval and a private operator QA evidence manifest.
- The native error screen now offers **Show technical details**: failing request (path only), HTTP status/reason, an allow-list of response headers including `cf-ray`, whether the response carried the app's own security headers (distinguishes an edge-generated 5xx from an app error), recent sub-resource failures and page script errors, plus app/Android/WebView versions. Nothing is uploaded or persisted; text leaves the device only through Copy or Share, with queries, long identifiers and cookies stripped.
- Fixes the full-screen "HTTP 503" shown on every in-app link tap. Cloudflare Speed Brain makes the browser prefetch same-origin links and refuses non-eligible (dynamic) pages with an empty `503` and `cf-speculation-refused`; Chrome/TWA ignored that, but WebView reported it as a main-frame error. The wrapper now ignores speculative prefetch failures (response `cf-speculation-refused` or request `Sec-Purpose`/`Purpose: prefetch`) and records them only in the technical-details log. A real 5xx on a page the user opened still shows the error screen.

## Not implied by a successful build

No genuine phone/tablet endurance run, print-model certification, Play license-tester purchase/refund/RTDN acceptance, account/store policy approval, or Play rollout is implied. Release remains gated by \`docs/android-release/b8-release-readiness.md\`. The Play internal-draft upload workflow is **manual only** and never distributes a public production release. The Next.js site remains the source of authenticated merchant UI, operations and financial authority.
