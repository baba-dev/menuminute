# MenuMinute Restaurant Manager — Android WebView

The existing HTTPS merchant UI is now hosted by a first-party Android WebView. There is no second frontend or bundled copy of the Next.js application.

- Application ID, upload key, Play App Signing key, listing, version planner and existing subscription IDs remain unchanged.
- Target/compile API 36, minimum API 26, Java 17 and Gradle 8.13.
- Launch is always `https://food.bababuilds.com/api/app/launch`, retaining the Play-mode cookie and existing server authorization.
- The origin-restricted AndroidX WebKit message bridge supports native Play Billing, browser authentication, document printing and theme synchronization. Purchase verification, entitlement and acknowledgement remain server-owned.
- Existing Bluetooth Classic / USB receipt printing is retained; BLE-only printing and closed-app notifications are explicitly unavailable pending native parity.
- Google OAuth runs in an external browser with explicit approval and a short-lived, one-use, proof-bound session handoff. Linking a new Google identity to an existing account must currently be done on the website. MFA accounts use email/password and authenticator in the app.
- Digital Asset Links are still required for verified merchant App Links and browser sign-in return.
- WebView and Chrome have separate cookies; an existing TWA installation may require a fresh login after updating.

## Build and release

```bash
cd android
gradle :app:assembleDebug :app:bundleRelease
```

The debug APK is for local QA. The protected signed AAB workflow remains unchanged: it only signs reviewed main commits after successful CI. Deploy the web counterpart first, then install the signed candidate from Play Internal testing. Do not upload an unsigned bundle or use a different signing identity.

See [WebView acceptance](../docs/android-release/webview-acceptance.md) for the release gate and current limitations. No physical device, Play license-tester purchase, camera, printer or notification parity is implied by a successful compile.
