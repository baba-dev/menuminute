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

## Second implementation slice

- KDS stale-data warning persists during recovery; a stalled or noncompliant transport releases the single-flight lane after 12 seconds. Aborted responses cannot replace a current snapshot. Wake lock is released on revocation. SSE heartbeats prove transport activity, not authoritative ticket freshness: a failed reconciliation stays in recovery until a successful snapshot, and heartbeats no longer reset the stale-data timer. Existing and added regression tests cover these cases.
- Billing connection setup: 10 seconds; close the failed client rather than overlap service connections. Read operations: four concurrent, 12 seconds each; late callbacks ignored. Purchase preparation: 25 seconds, matching-attempt callback guard and foreground check. After payment sheet opens, 140-second callback deadline marks outcome unknown and blocks another native purchase; restore remains read-only and server holds remain authoritative. No automatic payment retry. A closed client requires reopening the app.
- Debug-only, origin-restricted synthetic echo samples 30 round trips independently of the production bridge. Native logcat records p50/p95 integer milliseconds and initial document elapsed time. Smoke captures memory/CPU and timing summary. These do not establish hydration latency, native first frame, or real device p95.
- Existing isolated browser fixtures now exercise offline POS cart retention, quote re-fetch and no automatic submission, plus KDS online snapshot recovery. No real payment or production outage simulated.
- Run the read-only endurance sampler on an explicitly selected isolated QA device with an authenticated synthetic POS/KDS open: `ANDROID_SERIAL=<qa-device> bash scripts/android/operational-soak.sh`. Default 8 hours, 60-second sampling, bounded ADB calls. Capture PSS/RSS/CPU and app process continuity, then correlate with backend SSE lease counts, ticket freshness, and ANR/crash evidence. The sampler does not itself establish correct kitchen behavior or ANR absence. No soak has been executed here.
