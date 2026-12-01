# Data Safety and Play Console inputs — Android WebView

**Working audit, not a completed Google Play declaration.** Re-evaluate on the exact Play-signed APK and the **live first-party WebView** served from \`https://food.bababuilds.com\`. Android/WebView data collection, server processing and third-party SDK/provider flows all belong in the owner-reviewed answer. Google explicitly includes first-party code delivered to an app WebView in Data Safety disclosures: [Play Console guidance](https://support.google.com/googleplay/android-developer/answer/10787469).

## Android permissions (actual source manifest)

The explicit Android manifest requests **INTERNET**, **CAMERA**, **POST_NOTIFICATIONS**, **BLUETOOTH**, **BLUETOOTH_ADMIN**, **BLUETOOTH_CONNECT**, **BLUETOOTH_SCAN**, **ACCESS_FINE_LOCATION**, and **ACCESS_COARSE_LOCATION**. The two older Bluetooth permissions and two location permissions are limited to **Android 11/API 30 and below**; Android 12+ Bluetooth scan declares \`neverForLocation\`. The camera and notifications require contextual user permission. Camera permission should be requested for explicit capture, not ordinary gallery selection. Bluetooth permissions are needed for opt-in device/printer workflows; the user selects a printer explicitly. No location data is needed for store operations, but older-Android BLE discovery may involve a location permission; verify runtime behavior rather than claiming no location permission exists.

AndroidX, Google Play Billing, Firebase Messaging or other dependencies can introduce **merged permissions** (for example Billing, wake lock or network state). Sign-off must inspect the final APK permission inventory. The B8 release gate fails unexpected explicit or merged permissions, so declaring a new permission requires a separately reviewed source policy change.

## Data categories to review against real features

- **Personal info:** owner/staff names, email, authentication/security metadata, optional phone numbers and guest CRM fields, used for account access, support, permitted notifications and service operations.
- **Purchases/financial activity:** restaurant orders, staff-attested POS tenders, guest purchases, payment status and any retained business receipt records. Google Play subscription purchase tokens, order IDs and renewal/entitlement state are sent to the server for verification. MenuMinute does **not** receive a buyer's Google payment card details.
- **Photos and files:** user-selected menu images, optional AI import files and PDF/CSV receipt/export handoff. Android's private temporary cache and external file-sharing target must be included in storage/disclosure review. A file deliberately shared by the user can leave the app.
- **App activity and device identifiers:** security sessions, Android installation/FCM identifiers for optional push registration, feature usage, requests and service-side abuse controls.
- **App performance and diagnostics:** backend service request logs and any enabled app/error monitoring. Native B7 synthetic startup/bridge timings log only numeric milestones to local logcat; they do not by themselves prove zero diagnostic collection elsewhere.
- **Optional third parties:** Google/Firebase for messaging and Play Billing, Google OAuth if chosen, email and cloud hosts, web analytics, AI generation/interpretation providers, payment processing on the web, and other integrations. Identify whether each flow is classified as a service provider, collection, sharing, ephemeral processing or a user-initiated transfer under Google's definitions.

## Owner declarations to verify

1. Record **what is collected, shared, encrypted, optional/required, and why**, by data type — from the app, the server and SDKs. Do not assume "no native analytics SDK" means the WebView collects no analytics.
2. Verify the exact public policy \`https://food.bababuilds.com/privacy\` and external deletion path \`https://food.bababuilds.com/delete-account\` work on signed Android installs, with in-app deletion initiation. Match actual retention laws and existing deletion handling.
3. Verify app/developer legal naming (MenuMinute by BabaBuilds), account access, business-facing audience, target markets, privacy effective date and age/content disclosures. Do not invent a new effective date without legal sign-off.
4. Confirm app-side digital subscriptions use verified Google Play Billing, and web checkout is **not** available inside the Play app. Keep Billing disabled for commercial operations until B4 real-license acceptance.
5. Compare the Console Data Safety answer against the exact compiled APK permission list and the actual enabled production services; preserve the reviewed Console export or screenshots in the private B8 evidence dossier.

Android privacy defaults: \`allowBackup=false\`, \`usesCleartextTraffic=false\`; Firebase automatic initialization and analytics collection are disabled in the application manifest. Android-origin bridge is restricted to the first-party HTTPS document. These source controls are not substitutes for testing data collection, sharing and privacy-law compliance.
