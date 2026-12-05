# Android release programme — current WebView and Play status

**As of 1 December 2026: B6/B7 implementation and automated acceptance completed on draft PR #372. B8 is the release/quality and operational acceptance phase.** Source CI and emulator smoke do not certify signed physical devices, actual printers, license-tester purchases, Play policy declarations or production approval. See the canonical [B8 release readiness and staged rollout guide](b8-release-readiness.md).

## Architecture

- The Android package \`com.bababuilds.menuminute\` is a **first-party Android WebView**, not the earlier TWA/Chrome wrapper. It loads the authenticated Next.js merchant site at \`https://food.bababuilds.com/api/app/launch\`; owner/team, outlet authorization and financial calculations stay server-side.
- The Play-mode HttpOnly cookie is a **commerce restriction**, not an Android attestation or authentication token. The native bridge is bound to the first-party origin and current main document.
- The app uses API 36 compile/target, minimum 26, protected upload-key signing, and a distinct Google-managed Play App Signing identity. No new package or replacement key should be generated.
- The first-party WebView and external Google browser sign-in have separate cookies, with a one-time proof-bound handoff and an explicit shared-device session clearing flow.
- Staff POS, order and Kitchen mutations are online-only. Google Play is authoritative for native subscriptions, and server/SQL remains authoritative for entitlements, payment outcomes and receipts. Bluetooth Classic/USB/optional BLE native printing require per-device acceptance.
- \`ANDROID_PUSH_ENABLED\` and \`PLAY_BILLING_ENABLED\` are not inferred enabled from code. Verify the running deployment and real Google/FCM configuration separately.

## Four release gates

1. **PR code quality:** required CI including source/permissions gates, exact-head emulator API 35 and 36, security and browser/database suites.
2. **Signed candidate:** the restricted signing workflow only on reviewed current \`main\` after green push CI and emulator smoke; validate upload-key signature, version, package and merged APK permission inventory. No Play upload is triggered by signing.
3. **Internal testing:** optional operator-approved protected \`android-play-publish\` action uploads the same candidate to Play \`internal\` as \`draft\`, not distributed. Install the candidate from Play after the Console owner has authorized a test release; record the **Play app-signing** certificate, not the upload-key certificate.
4. **Production eligibility:** genuinely completed B4 licensed financial tests, B7 independent eight-hour Kitchen/POS runs and device/printer/privacy QA, plus Play Console reviewer access, Data Safety, store listing and app deletion review. The separately reviewed, private B8 acceptance manifest is required before human authorization; no automatic production publishing is implemented.

## Reference documents

- [B8 staged release and operator controls](b8-release-readiness.md)
- [WebView feature and auth acceptance](webview-acceptance.md)
- [B7 performance and soak plan](b7-resilience-plan.md)
- [Device and printer test matrix](device-test-matrix.md)
- [Play Billing setup and incident runbook](play-billing.md)
- [Privacy and Data Safety matrix](data-safety.md)
- [Play content declarations](play-compliance.md)
- [Protected upload-key setup](signing-setup.md)
- [Reviewer account](play-review-account.md)

The legacy \`mobile-production-plan.md\` and older Android documents contain historical TWA findings. Follow this README and the B8 guide for the current WebView release; do not reuse TWA-specific permission or fullscreen assertions.
