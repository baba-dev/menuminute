# B7 — Android performance, resilience and operational acceptance

Status: **PR #372 merged; post-merge hardening and operational certification remain OPEN**. Green CI is not proof of native hardware or sustained service.

## Safety and compatibility invariants

1. Financial and Kitchen mutations are **never** automatically replayed. A client timeout, cancellation or 5xx cannot prove that the server did not commit.
2. The server owns authentication, outlet isolation, prices, tax, order state, idempotency, provider payment status and entitled capabilities. Android only displays server-authorized data.
3. Recover a potentially submitted POS sale using a scoped **read-only** idempotency lookup with its original key and payload; a missing result is still uncertain. Do not mint a new key or grant a fresh checkout while an outstanding operation is unresolved in memory.
4. Kitchen SSE and GET carry untrusted data. Validate shape and cursor before applying. Older GET results must not overwrite newer authoritative SSE snapshots; heartbeats prove transport connectivity, not ticket freshness.
5. Do not include user ID, outlet ID, authentication cookies, raw URL/query strings, payment tokens, receipts, printer addresses or customer content in telemetry.

## Existing implementation retained

- 40-second initial HTTPS GET watchdog; at most two transient launch retries and no TLS override.
- Bounded single-lane downloads, private cache and explicit share intent; FCM pending registration deadline; 12-second session and KDS read deadlines.
- Native Billing setup/read deadlines and uncertain purchase hold after the Play sheet; no repeat charge.
- Kitchen snapshot freshness warnings, SSE cursor ordering, explicit WakeLock opt-in, POS known-offline blocks and tax-quote invalidation.
- Debug-only synthetic Android message echo reports p50 and p95 over 30 round trips. Debug echo is not production bridge latency.

## New B7 implementation

### B7-A: performance milestones

- Native logs first **pre-draw** (first frame eligible, not proof of pixels displayed), trusted initial document completion, first React root mount and debug-only synthetic bridge sample percentiles. All timing is monotonic and anonymous.
- On real signed/QA devices, additionally measure app-interactive latency on authentic login, POS and Kitchen screens, separately from hydration and initial document completion.
- Target budgets (not achieved claims): pre-draw under 1s, warm interactive under 2s, cold interactive under 4s on healthy network, local bridge p95 under 100ms. Collect device/network/percentile evidence and revise budgets for low-end hardware where justified.

### B7-B: transactional and stream recovery

- Bounded one-attempt POST deadlines, preserving unknown outcomes rather than replaying operations.
- POS `action=recover` is a **read-only, role/outlet-scoped** lookup of the original exact payload and idempotency key. An absent row never unlocks the uncertain UI. No customer contents persisted in localStorage/sessionStorage or diagnostics.
- Native UI blocks new POS checkout while uncertain, including after an absent lookup. Recovery uses the existing one-attempt request deadline; it never unlocks the draft on a timeout or an unconfirmed result. POS attachment errors require register verification. A durable, authorized operator reconciliation remains mandatory after app process death.
- Kitchen payload shape validation; malformed snapshots fail closed into recovery. GET requests initiated before a newer SSE snapshot cannot replace it at the same/older cursor.
- Kitchen operational POST success and subsequent GET failure are distinct: the action may be accepted but not freshly verified. Never claim confirmation based only on a POST timeout.

### B7-C: lifecycle and resources

- Preserve origin-bound bridge, authorization and current document generation; no native service background retry or persistent screen wake lock.
- Validate real device renderer death, rotation, camera/gallery cancellation, session switch during print/billing, pending Billing, native download cleanup and background/resume behavior.
- Printer output remains uncertain until the paper is visually verified; interrupts must never auto-reprint.

### B7-D: isolated operational soak

The existing sampler is enhanced for deterministic provenance and validation.

```bash
ANDROID_SERIAL=<isolated-qa-device> \
SOAK_BUILD_SHA=<exact-forty-character-candidate-sha> \
SOAK_ROLE=kitchen \
SOAK_QA_CONFIRM=isolated-qa \
SOAK_HOURS=8 \
SOAK_OUTPUT_DIR=qa-evidence/kitchen-b7 \
bash scripts/android/operational-soak.sh
```

Repeat separately using `SOAK_ROLE=pos` and an independent output directory. The existing app must already be running with **synthetic QA records**. No automated live orders, login, printer transfers, purchases or customer data are generated.

The sampler requires a specific device, declared role and source SHA, refuses overwriting prior evidence, records installed versionCode, process identity, PSS/RSS, CPU and foreground continuity, and writes a restricted output directory. The summary validator requires a full eight-hour sample window and will flag missing samples or process continuity failures.

**A valid telemetry summary is NEVER B7 operational approval.** Correlate it with backend SSE lease metrics, ticket cursor/snapshot freshness, read/write request outcomes, ANR/crash traces, payment and POS register reconciliation, memory trend and documented outage/restart exercises. Record signed APK/AAB digest, Play install status, API and WebView versions, tested printer models, operator and timestamp separately.

## Failure injection matrix

| Scenario                                          | Required state                                                |
| ------------------------------------------------- | ------------------------------------------------------------- |
| No network before POS submit                      | No POST                                                       |
| POS POST commits, response lost                   | Read-only exact-key lookup confirms same sale                 |
| POS POST is still processing                      | Missing lookup remains uncertain, no new checkout             |
| Revised payload using an old key                  | Conflict, not false confirmation                              |
| Kitchen heartbeat but GET returns 503             | Recovering state and stale warning                            |
| Malformed or rollback SSE cursor                  | Reject without corrupting tickets                             |
| Older GET finishes after newer SSE                | Newer verified ticket wins                                    |
| Kitchen POST accepted; read-after-write GET fails | Uncertain verification, no automatic repeat                   |
| Session revoked mid-stream                        | Clear protected tickets, block commands and release wake lock |
| Renderer dies, device rotates, app backgrounded   | No form or financial replay, explicit recovery                |
| Print transfer interrupted                        | Warn about partial paper output; no implicit resend           |
| Google Play sheet callback times out              | Preserve unknown purchase hold; restore only                  |

## CI requirements

Mandatory lint/format, strict TS, source-contract unit tests, four PostgreSQL/Redis shards, six browser shards, secret scanning, production compile/build, Android debug/unsigned bundle build and API 35/36 strict emulator startup on the **same final SHA**. CI cannot certify actual signed hardware, startup budgets, backend soak correlation, or real Play Billing/printer acceptance.

## B7 exit and handoff

**Automated code completion** requires all CI green and no known P0/P1 regression in tested code. **Operational certification** additionally requires complete QA phone/tablet timing evidence, both real eight-hour sessions, authorized backend/financial state reconciliation, renderer/revocation/fault-injection tests and a reviewed exception register. Record each missing acceptance row as OPEN, never pass by inference.

B8 signing and Google Play acceptance remain independently blocked until B7 operations and B4 financial gates are approved. No production deploy, migration, Play upload, signed release or enabled purchase is authorized by this document.
