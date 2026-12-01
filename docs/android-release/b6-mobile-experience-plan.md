# B6 — Native mobile experience and accessibility

Status: planned, not implemented. Start from a green B5 head. Preserve the existing Ink & Ember web design, responsive workspace navigation and the Android origin/authorization/commerce boundaries. No new shell or duplicate native POS/KDS UI.

## Scope and implementation sequence

1. Native launch and theme: align launch and retry surfaces with existing appearance tokens in Android themes/colors and MainActivity; no blank white frame between splash, WebView and error overlay. Distinguish slow initial load from offline/TLS errors, keep retry user-controlled. Verify OS theme and app preference, including first launch, theme changes and configuration recreation.
2. System bars, keyboard and cutouts: native root owns system-bar/IME insets; WebView safe-area CSS must not double-pad. Verify gesture/three-button navigation, landscape, split screen, foldables and Android 15/16 edge-to-edge. Ensure keyboard does not obscure email/password, search, cart, quantity or payment inputs. No global zoom restriction.
3. Back and modal behavior: inventory existing workspace drawer, command palette, modal/dialog and POS cart flows. Define priority for transient overlays, then in-app navigation, then exit. Do not discard unsaved changes or replay financial mutations. Predictive back only when supported; preserve browser fallback.
4. Responsive operational surfaces: audit workspace.css, workspace-ux.css, workspace-delight.css, POS css, KDS kitchen.css, billing, onboarding, menu capture/review, device settings. Fix horizontal overflow, unreachable actions, cramped touch targets, sticky/footer collisions, landscape and tablet layouts. Keep current workflows and components; native WebView must not diverge from web/PWA design.
5. Camera, files, native print/settings and accessibility polish: contextual denial messages, camera/gallery handoff and cancellation, accessible labels, focus return, live announcements, text scaling, contrast and reduced motion. Preserve grant-bound receipts and uncertain-print states. No permission auto-prompts, background location, battery exemption or replay.
6. Optional KDS keep-awake: only on the active, visible and authorized kitchen screen; explicit operator choice, clear state, release on navigation/background/sign-out. Prefer existing screen wake-lock support if functional; native fallback must not be persistent or run on other routes.

## Acceptance gates

- Automated browser checks at 320, 360, 390 and 430 CSS px phone widths; 768 and 1024 tablet widths in both orientations. Include light/dark and keyboard-open states where supported. No viewport-wide horizontal overflow; intentionally scrollable data regions are exempt. Touch actions at least 44 CSS px where feasible, 48 dp native controls.
- Capture actual candidate screens: signed-out, dashboard, navigation, POS cart and tender (non-charging fixture), receipt, KDS station and expeditor, menu capture/review, billing, printer settings. Compare light/dark screenshots and check readable text at 200% scaling. No invented screenshots.
- Native API 35/36 emulator lanes plus physical API 26–34, 35 and 36 coverage as available; record WebView version, SHA, orientation, input mode and tested result. Validate rotation, IME, cutout, back, external browser return, native permissions, focus and recents privacy.
- Existing unit, PostgreSQL/Redis, production browser, Android build and startup smoke checks must remain green. Add targeted regression tests to existing suites, not relaxed assertions. Browser fixtures cannot prove native IME, system-bar or external-browser behavior; record these separately.
- Do not enable paid billing, change payment behavior, add new navigation chrome, replace theme tokens, introduce passkeys, or claim physical printer compatibility. B7 owns performance/reconnect/endurance budgets; B8 owns release/signing/compliance.

## Definition of done

No known blocking layout, back-stack, keyboard or accessibility defect on tested supported devices. Existing B5 reset, session revocation and B4 payment boundaries remain intact. Evidence includes actual candidate-build captures and test records; untested devices remain explicitly pending.
