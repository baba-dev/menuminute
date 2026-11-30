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
