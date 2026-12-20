# B8 — Android WebView signed-release and Google Play acceptance

**Status: code-level B8 controls implemented for draft PR #372; NOT signed-device or Play release approval.** This plan supersedes TWA-era statements in older documents. B4 Play financial acceptance and B7 physical endurance acceptance remain independent release blockers.

## Four distinct release stages

1. **Reviewed PR / source acceptance.** Exact final PR SHA must pass the mandatory 19-job CI quality gate and strict API 35/36 emulator startup. The emulator visits the already deployed website, not necessarily the candidate backend. Merge only under the repository's review policy; never use a failing CI waiver.
2. **Protected signed candidate — no distribution.** After merge, the source must still be current \`main\` with successful \`push\` CI and API 35/36 smoke on the exact same SHA. The signed workflow checks the explicit permissions, origin-bound WebView contract, upload-key signature, versionCode, min SDK 26/target SDK 36, and merged APK permission inventory. Retain exact source SHA, workflow run ID, AAB SHA256, versionCode and test APK. Secrets stay in the \`android-play-internal\` environment. The upload-key APK is NOT a Play-installed, app-signing-key-verified install.
3. **Operator-approved internal draft — still no distribution.** After reviewer approval in the separately protected \`android-play-publish\` environment, a manual GitHub Action can upload the exact signed AAB to Google Play **internal track, status draft, changesNotSentForReview**. It checks the source against current \`main\`, explicit operator acknowledgement, bound protected SHA/run ID, deployed web SHA, version floor and public App Signing Digital Asset Links. It neither initiates distribution nor enables Billing, push, payments, printer access or any feature switch. Owner then decides in Play Console whether to submit and distribute to internal testers. First-time Play upload/App Signing enrollment may require the owner to upload manually, before the automatic draft path can verify the app signing certificate.
4. **Signed Play install / B4+B7+B8 operational acceptance.** Once test distribution exists, install that app from Google Play and verify the **app-signing** certificate, not the upload certificate. Run genuine QA on representative phones/tablets, BLE/Classic/USB printers as advertised, on-device Google OAuth/MFA, privacy/account deletion, and real license-tester purchases. Complete **both** eight-hour isolated POS/KDS soaks and backend/ANR/reconciliation correlation. Then complete the separate signed evidence report and owner policy review. Only after this may the owner authorize closed testing and later production. This repository does not contain an automatic public production release action.

## B8 source and artifact gates

\`\`\`bash
python3 scripts/android/b8-release-gate.py source
python3 -m unittest discover -s tests/android -p 'test_*.py' -v

# On an owner-controlled signing runner, after release APK assembly:

aapt2 dump permissions app-release.apk > merged-permissions.txt
python3 scripts/android/b8-release-gate.py apk-permissions merged-permissions.txt
\`\`\`

The source checker verifies exact explicit Android permissions, API 26–36, package identity, legacy location caps, backup and cleartext denial, component export policy, secure origin-only WebView and supported native Billing dependency. The signed candidate job also rejects unexpected dependency-merged permissions. Changes to the manifest must be reviewed with Play Data Safety; **do not add a new permission to the allowlist just to make CI green**.

The Play version code must exceed the highest already accepted versionCode in the **actual Play Console**, not merely be higher than a previous CI run. The protected publishing workflow requires \`PLAY_HIGHEST_ACCEPTED_VERSION_CODE\` with the Console value (use \`0\` only if no version has ever been accepted). Verify package \`com.bababuilds.menuminute\`, signing identities, SDK, WebView launch, and \`https://food.bababuilds.com/.well-known/assetlinks.json\`.

## Protected GitHub environment configuration

Owner verifies via repository Settings → Environments that \`android-play-internal\` and \`android-play-publish\` are restricted to \`main\`, with required reviewers and no bypass where supported. Unknown environment names can auto-create unprotected environments: **do not enable publishing before reviewing protection settings**.

Set these \`android-play-publish\` **environment variables** only after the corresponding review (no private keys):

- \`PLAY_PUBLISH_ENABLED=true\`: explicitly permit internal draft upload only.
- \`PLAY_DRAFT_APPROVED_SHA\`: exact signed 40-character current-main SHA inspected by the reviewer.
- \`PLAY_DRAFT_APPROVED_RUN_ID\`: exact successful signed-run ID for that SHA.
- \`PLAY_DEPLOYED_WEB_SHA\`: SHA verified as live on the production web origin; must match the candidate.
- \`PLAY_HIGHEST_ACCEPTED_VERSION_CODE\`: actual largest Play-accepted version code, or 0 before initial acceptance.
- \`PLAY_APP_SIGNING_SHA256\`: SHA-256 from **Play Console → App integrity → App signing**, matching the live public assetlinks URL; never substitute the upload-key certificate.
- \`PLAY_WIF_PROVIDER\`, \`PLAY_SERVICE_ACCOUNT_EMAIL\`: approved short-lived Workload Identity Federation provider and Play service account, restricted to the environment and app. Do not commit Google JSON private keys.

In GitHub Actions → \`Google Play internal draft submission\`, run from **main** and provide the reviewed successful \`signed_run_id\`, exact \`approved_sha\` and acknowledgement \`INTERNAL_DRAFT_ONLY\`. All bound environment checks must match. Success means **only a draft AAB upload**, not an approved Play release. If environment controls are missing, uploading must fail closed. Never broaden \`tracks: internal\`, \`status: draft\` or \`changesNotSentForReview: true\` to bypass a gate.

## Physical and financial acceptance dossier

Use the immutable **private** operator evidence record template:

\`\`\`bash
cp docs/android-release/b8-acceptance.template.json /secure/qa/b8-acceptance.json

# Owner fills actual source/web SHAs, signed run ID, bundle digest, version code,

# every gate status and its independently preserved evidence SHA256.

python3 scripts/android/b8-evidence.py validate /secure/qa/b8-acceptance.json
\`\`\`

The validator requires independent evidence for 26 specific gates: Google Play signed install; assetlinks; Android 10/13/15/16 phones; tablets/accessibility; Google login, MFA and revocation; camera/gallery/download; POS duplicate prevention; independent eight-hour Kitchen and POS runs; backend SSE and ANR evidence; Bluetooth Classic and USB printing at 58/80mm plus interrupted-transfer handling; B4 real license-purchase, pending/cancel, renewal/restore and refund/RTDN; Play payment policy; privacy/Data Safety; account deletion; review access; and store listing. An evidence digest makes a row traceable, but does **not** prove it truthful. The CI tests use synthetic fixtures only and **never produce an accepted QA dossier**. No private account names, photos or payment tokens belong in the repository.

The 8h telemetry sampler provides resource/process samples only; it does not certify financial reconciliation or ticket correctness. A completed validator record must be independently reviewed by an accountable release operator and cannot itself push to Play.

## Play declarations that need human review

- The Android app is now **WebView**, not TWA. Google says the Data Safety form also covers data collected by first-party code in a WebView. Disclose account identifiers, guest/contact fields, orders and purchase history, uploaded images, diagnostics and appropriate service-provider sharing/retention, based on the _live_ deployed app. See [Data Safety working matrix](data-safety.md). Do not claim that Android only requests INTERNET.
- Current explicit manifest permissions include CAMERA, POST_NOTIFICATIONS, BLUETOOTH, BLUETOOTH_ADMIN, BLUETOOTH_CONNECT, BLUETOOTH_SCAN, older Android ACCESS_FINE_LOCATION/ACCESS_COARSE_LOCATION (both maxSdk 30), plus INTERNET. Dependency manifests may add Billing, FCM/wake and network permissions; inspect the **merged signed APK**.
- For accounts created inside the app, Play requires in-app deletion initiation and a public web deletion option. The owner must test \`https://food.bababuilds.com/delete-account\` and verify actual retention. Review public \`/privacy\`, app-name/legal-entity consistency and marketing communications choices.
- Digital software subscriptions sold inside the Play app must use compliant Play Billing unless a reviewed regional exception applies. Never display web Razorpay checkout or steering links. Keep \`PLAY_BILLING_ENABLED=false\` until B4 license tests, RTDN and financial reconciliation pass.
- As of August 31, 2026, general new/updated Play mobile apps target API 36 or higher; this project targets 36. [Google target API policy](https://support.google.com/googleplay/android-developer/answer/11926878).
- For **personal** developer accounts created after November 13, 2023, the current production-access route generally requires at least **12 continuously opted-in testers for 14 days**, then an application for production access. Check account-specific Console eligibility; an internal test does not automatically satisfy the closed-test requirement. [Google testing requirements](https://support.google.com/googleplay/android-developer/answer/14151465).
- Play Console may require a review of the first internal release. Console review status, declarations, production access and rollout controls must be confirmed by the account owner. No source test can attest to Play approval.

## Operational rollback, monitoring and sign-off

- Use Play's internal track and review release notes, warnings, pre-launch report, Android vitals, billing errors and user reports. Keep rollbacks and staged production under human control.
- **Do not downgrade** versionCode, substitute another signing identity, disable SQL/tenant checks, revoke receipt print safeguards, or auto-replay uncertain financial mutations.
- A withdrawn Play release does not reverse a financial transaction. Reconcile duplicate charges, RTDN and subscriptions against Google Play and the restricted billing ledger before changing grants.
- Maintain a safe recovery path for the last known-good web release. An app shell and the live web application form one release compatibility boundary. Preserve API compatibility for already-installed native clients.
- Owner signs off the real AAB's data collection, permission prompts, review-account accessibility, App Signing certificate, B4 financial behavior and B7 endurance evidence _before_ promoting beyond internal test.

**Current disposition: B8 source implementation/test work may be complete after exact-head CI, but signed hardware testing, Play access, policy and financial review remain open unless new independently verified evidence is attached.** No account, review credential or signing key has been handled by this PR.
