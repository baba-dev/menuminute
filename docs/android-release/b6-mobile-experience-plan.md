# B6 — Native mobile experience and accessibility

Status: **implementation on PR #372; final-head CI and physical acceptance required**. Baseline is the previously green B7 head. B4 financial correctness, B7 operational endurance and B8 publishing remain independent release blockers.

## Non-negotiable boundaries

- Preserve package/signing identity, existing Next.js UI, Ink & Ember appearance, Play purchase reservations, backend authorizations and WebView origin restrictions.
- No new native POS/KDS duplicate interface, passkeys, uncontrolled back-history restoration, automatic payment/print/kitchen command replay, storage or permission bypass.
- Native root consumes API 30+ system bars, cutouts and IME insets. Web content must not double-pad its body. Validate older devices independently.
- Treat a finished page load as separate from interaction readiness. Browser and emulator tests never certify real signed hardware.

## Implemented B6 source changes

1. **Native lifecycle, appearance and error UI:** consistent system-bar icon contrasts; manifest-declared `uiMode` configuration handling and trusted `system`/`light`/`dark` preference synchronization without routine WebView recreation; dark-aware, click-blocking launch overlay; accessible error announcements; differentiated network/server/TLS error copy with existing fail-closed TLS behavior; touch-size retry control.
2. **Back navigation:** current trusted document has one opportunity to handle a visible modal/drawer/alertdialog or a registered operational editor before native WebView history fallback. The native response is document-generation bound, single-flight and bounded; a stalled renderer cannot navigate a subsequent account's document. React dialogs consume Back without traversing underlying history. POS ticket closes on Back; a busy operation or dish editor blocks unsafe navigation. Predictive home animation is not claimed when custom interception is required.
3. **Responsive operator controls:** native-WebView-specific safe-area ownership, 44px POS quantity controls, responsive long dish names, small-phone workspace sheets, keyboard-resizable mobile ticket with scroll isolation, mobile ticket focus return and expanded browser viewport matrix.
4. **Contextual camera/files:** an ordinary image-picker request does not demand CAMERA permission. Only an explicit image capture request triggers the native permission flow; denied capture falls back to gallery with an explanation. Existing private FileProvider and MIME/URI verification remain.
5. **Kitchen keep-awake:** default OFF; only explicit authorized Kitchen operator intent activates the browser wake lock. It releases on hidden/unmount/revocation, reflects unexpected OS wake-lock release, avoids duplicate concurrent lock requests, and does not create a native background service.
6. **Printer accessibility:** printer title is an accessibility heading on supported Android versions; existing 48dp device choices and buttons, bounded BLE/USB operations, operator confirmation, one-attempt grants and uncertain-transfer warnings remain. Hardware Back and Close during active transfer now require explicit confirmation and warn that the physical receipt may be incomplete. Completion remains transport-level only.
7. **Regression coverage:** DOM-level modal/Back dispatch, React KDS explicit wake-lock behavior, widened Kitchen Pro viewport/landscape assertions, existing Android API 35/36 startup jobs, strict TypeScript, source-contract and billing/security suites.

## B6 remaining acceptance evidence — do not infer from code or CI

| Gate                                                                 | Source implementation                                | Acceptance evidence                                          |
| -------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------ |
| Native splash + light/dark transition                                | Implemented                                          | Signed candidate video/screenshots pending                   |
| Android 26–34 / 35 / 36 bars, navigation mode, IME, cutout, rotation | Insets and lifecycle changes present                 | Physical API 26–34 and signed API 35/36 pending              |
| Back overlays, POS drafts, browser return and account reset          | Implemented / regression tests                       | Signed-device Back + process-death acceptance pending        |
| 320/360/390/430/600/768/1024 CSS px and 844×390 Kitchen landscape    | Browser assertions added                             | Final-head browser CI pending                                |
| POS tender, menu capture/review, onboarding and billing at 200% text | CSS and existing controls                            | Complete screen-by-screen evidence and manual review pending |
| TalkBack, Switch Access and contrast                                 | Accessible semantics retained and targeted additions | Manual assistive-technology audit pending                    |
| Camera/gallery cancellation, URI scopes                              | Contextual request code                              | Physical app-to-camera/gallery tests pending                 |
| BLE GATT, Classic, USB 58/80mm receipts                              | Existing native UI improved                          | Physical printer tests pending                               |
| B5 Google handoff, MFA, shared-device sign-out                       | Boundaries preserved                                 | Physical browser/MFA/session-revocation tests pending        |
| B7 long-running KDS/POS resilience                                   | Not changed in B6                                    | 8-hour candidate soak pending                                |
| B4 Play ordering/subscription lifecycle                              | Not changed in B6                                    | Licensed tester + scheduled reconciliation pending           |

## Physical QA procedure

Record each result as: commit SHA, APK/AAB version, API level, Android WebView version, device model, OS navigation mode, orientation, theme, font scale, expected behavior, observed behavior and sanitized screenshot/log reference. Never record auth cookies, purchase tokens or actual customer receipts.

1. Fresh install light/dark, cold and warm launch, airplane mode, timeout, server 5xx, TLS failure, app restart and renderer death.
2. Gesture/three-button Back: keyboard, More, notifications, command palette, POS ticket, unsaved edit, authenticated navigation and secure exit. Repeat under process death and shared-device sign-out.
3. Enter passwords, MFA, POS notes, menu variants, dish prices, outlet search and kitchen station names with the keyboard visible, in portrait/landscape and at enlarged text. Ensure no hidden primary action or unwanted horizontal scroll.
4. Camera/gallery selection, denied permissions, cancellation, large files, revoked URI, app rotation and sign-out during file chooser.
5. Printer discovery and explicit selection (Classic, supported BLE profiles and USB), permission denial, disconnection, timeout and uncertain partial transfers. Check actual paper. No implicit retry.
6. Check Kitchen screen-awake opt-in, background/foreground release, user logout, outlet permission revocation and unsupported browsers.
7. Inspect TalkBack headings/roles, focus restoration, error announcements, non-color status cues and keyboard-only workflows.

## Merge policy

Keep PR #372 in draft until current-head CI is green and required signed-device evidence exists. No Play publication, production migrations, real payments or deployment is performed as part of B6. B6 may be code-complete ahead of its physical acceptance; that is not production readiness.
