# WebView migration — closed-testing acceptance

This document supersedes TWA-specific launcher and browser capability statements in earlier Android release documents. Web and older TWA clients remain supported by the server.

## Release sequence

1. Review the PR, including authentication, billing and origin-boundary code. Require green quality, tests, typecheck, build and emulator smoke.
2. Deploy the corresponding web release before distributing the new Android binary. Verify the relative launch redirect, Play cookie and verified App Links on the real HTTPS origin.
3. Generate the protected signed AAB candidate from reviewed main, using the current upload key and a higher version code. The exact main SHA must pass both emulator lanes before signing; a separate signed APK is retained for clean-install checks.
4. Install from Play Internal testing (required for the actual Play App Signing certificate; an upload-key signed APK may not update a Play-installed copy). Confirm the installed package remains `com.bababuilds.menuminute`. Record app, WebView, Android and web release versions.
5. Exercise the following on physical devices before uploading the closed-track release.

| Area           | Required evidence                                                                                                                                                                         |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Launch         | Native WebView activity foreground; splash then real login; signed-in restart; no Chrome handoff for normal UI                                                                            |
| UI             | Light/dark, 320–430 px phones, tablet, keyboard, rotation, cutout, navigation and offline retry                                                                                           |
| Authentication | Email login, registration, verification, TOTP and logout; Google in external browser; explicit approval, wrong verifier, replay, expiration, revoked source, cancellation and return link |
| Billing        | Both allowed SKUs, monthly base plan, cancellation, pending purchase, restore, server-verified entitlement and acknowledgement; no external SaaS checkout                                 |
| Uploads        | Gallery, camera capture, camera denial, QR camera, malformed URI; import wizard and upload progress                                                                                       |
| Downloads      | PDF, CSV, images, blob links, Android share/save, authenticated download without redirecting cookies                                                                                      |
| POS/KDS        | Order lifecycle, payment attestation, native receipt intent, paired SPP and USB printer, PDF, reconnect without duplicate sale                                                            |
| Limits         | BLE controls hidden, background push disabled with a notice, Google account linking on website only                                                                                       |

## Security and maintenance

- Only the exact HTTPS first-party origin can send main-frame native messages. No unrestricted JavaScript interface, cleartext, file URL access, mixed content or TLS override.
- Browser handoff codes expire after 90 seconds and are consumed atomically only with the initiating verifier. No session token crosses the bridge. Browser approval shows the account and a comparison code. Existing auth hooks and MFA gates remain authoritative.
- Android does not grant subscription entitlements or acknowledge purchases. A server-generated, non-PII organization identifier is attached to native checkout. The server verifies it with Google before registering new tokens; previously bound tokens retain their ledger ownership. Old TWA versions must update to initiate new purchases. Any unbound legacy purchase requires operator reconciliation rather than guessing its owner.
- Native file downloads never follow redirects with authenticated cookies. Native print intents reconstruct an explicit in-app intent and retain server-grant validation.
- Android versioning is preserved; signing now also requires green main emulator evidence and verifies a separate test APK. Native BLE and FCM are follow-up work. Never advertise hardware compatibility before testing.

## Current evidence

Source implementation and review only. CI, Android compilation, on-device verification, Play purchase testing and physical printing are release blockers until results are recorded. Do not treat the 14-day testing requirement as a substitute for these checks.

## Audit decisions

- The testing provider's guide is useful for wrapper conversion but does not guarantee Google Play approval. The app retains its genuine restaurant workflows and native printing. Google OAuth remains in an external user agent; WebView and browser cookies are not shared.
- Global pull-to-refresh is intentionally omitted in favor of existing explicit refresh controls and native retry. Reloading an in-progress POS sale, KDS action or menu import can lose state.
- The Android smoke workflow requires a real login destination on API 35 and 36. Transient HTTP probes retry within bounded time; failures remain failures.
- The source upgrade must not be mistaken for a Play-signed artifact. The separate APK is upload-key signed; use only for a clean install on a test device, not as an update over a differently signed Play installation. Record the Play Console highest version code, the signed artifact code and upload-certificate verification before promotion.
- Unregistered historical TWA purchases without an organization identifier need operator reconciliation. Keep Play billing disabled until the signed internal-test purchase, cancellation and restore scenarios pass. A pending/unregistered native purchase still depends on the app's restore flow if RTDN arrives before token registration; verify recovery and do not claim automatic background attribution.
