# B7 — Native performance and resilience

Status: first implementation slice, not production acceptance. B6 remains open independently.

## Invariants

- Only the initial trusted GET may retry automatically; never replay merchant form submissions, checkout, payment, receipt transfers or kitchen commands. Server authorization and idempotency remain authoritative. Offline financial writes are not supported.
- Every recovery UI distinguishes confirmed success, unavailable data and uncertain mutation results. No automatic logout for network errors or automatic sign-in after revocation.
- No secrets, receipt contents, purchase tokens, URLs with query strings or user identifiers in diagnostics.

## Implementation slice

- Initial launch gets a 40-second watchdog per attempt and at most the existing two transient GET retries. Deadline leads to explicit retry UI; TLS errors stay fail-closed. Measure native initial document load in sanitized logcat (not interactive-ready latency).
- Downloads use a single transfer lane, bounded executor, 20 MiB per-file limit, 100 MiB reserved cache budget, 32-entry cap and a 60-second read-loop deadline plus connection/read timeouts. Reject when busy or full instead of accumulating work. Files remain private; existing sign-out cleanup is unchanged.
- Pending Firebase registration expires in 55 seconds; late token callbacks are ignored. Session GET requests abort after 12 seconds, and route disposal cancels active checks.
- KDS coalesces snapshot GETs, aborts overdue and scope-disposed reads, refreshes on visibility/online recovery, stops periodic reads while hidden/offline, and clears UI timers. Post-command refresh is not satisfied by a pre-command read. Existing SSE and cursor/authorization checks remain. No command retry.
- POS disables new checkout/attach while known offline; reconnect invalidates the tax quote and obtains a new authoritative quote without replaying the sale. Existing idempotency keys and explicit uncertain-outcome handling remain.

## Remaining work and evidence

1. Measure cold and warm launch and native bridge latency on candidate builds, separating native first frame, trusted document, hydration and interactive controls. Targets: first native frame under 1s, warm interactive under 2s, cold interactive under 4s on a good connection; bridge p95 under 100ms excluding external operations. These are targets, not measured results.
2. Complete eight-hour KDS/POS soak, record process memory, CPU, request count, SSE leases, reconnect latency and ANR/crash evidence. Test slow and dropped connections, repeated foreground/background, renderer kill, outage recovery, storage pressure and login revocation.
3. Exercise pending Play Billing, notification permission and downloads across lifecycle interruption. Preserve unresolved checkout holds; no invented provider confirmation. Validate actual printer hardware separately.
4. Run strict mandatory CI and API 35/36 emulator smoke without relaxing destination detection. Existing smoke uses the deployed server, not the candidate backend. Capture real candidate-device evidence. Do not certify an unmeasured target.
