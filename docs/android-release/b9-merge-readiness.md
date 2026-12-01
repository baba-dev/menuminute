# B9.1 — MenuMinute Android integration: production and merge-readiness audit

**Date:** 1 December 2026 · **PR:** [#372](https://github.com/baba-dev/menuminute/pull/372) · **Disposition:** **CONDITIONAL NO-GO for merge/deploy until live host checks**. The app's code and PR CI are not evidence that the production host has the required root-owned backup, immutable migration history, helper version, signing identity or actual environment flags. B9.1 reviews a **web/worker production integration**, not a Play Store publication. New mandatory PR CI/emulator evidence must be attached for the exact final head.

## Scope and verified source facts

- PR branch syncs the newest \`main\` onboarding/css/browser fixes before final tests. Three changed main paths had unmodified originals on this branch; merged without conflicts. This is NOT a merge into \`main\`.
- The normal \`.github/workflows/publish-arm64.yml\` publishes the exact successful push-to-main CI artifact. \`.github/workflows/deploy-vps.yml\` subsequently **automatically stages and activates** that verified source SHA. A PR merge is therefore a real web/worker deployment attempt; do not treat it as just an Android AAB generation event.
- Root-owned helper \`infra/deploy/menuminute-release\` v7 enforces SHA/digest, root-owned immutable artifacts, web/worker runtime parity, exact append-only/checksummed SQL migration lineage, pre-cutover health, isolated Node24 and ERP readiness. With changed SQL, it mandates an off-host Restic backup of PostgreSQL **and media** before migrations and refuses a cutover if no new snapshot is seen.
- The candidate appends four migrations to the journal: \`0126_play_checkout_attribution\`, \`0127_android_push_foundation\`, \`0128_play_checkout_reservations\` and \`0129_play_reconciliation\`. CI runs real PostgreSQL/Redis shards against them. \`0128\` deliberately replaces the callable name \`app_private.begin_razorpay_checkout\` with a cross-provider wrapper, retaining the original function under \`begin_razorpay_checkout_v1\`. This requires genuine Razorpay compatibility testing. \`0127\` adds an outbox insert trigger that executes in canonical order transactions, even when native push is disabled, but selects no deliveries without opted-in subscriptions.
- Native push and Play Billing are **default off** in \`src/lib/config/env.ts\`. The new B9 root-helper candidate preflight rejects mismatched web/worker native push flags/outlet allowlists before migration. It must not reveal credentials.
- Play Billing requires a separately provisioned restricted billing role and Google license/RTDN acceptance. \`scripts/play-reconcile.ts\` exists but the five-minute billing-only scheduler is **not installed or verified** on production. This is a hard blocker to **turning Play Billing on**, not to a web merge with Billing strictly off.
- All source-only acceptance and emulators are weaker than a signed app installed from Google Play. B4 purchase recovery, B7 eight-hour real-device POS/Kitchen soaks, actual printers and Data Safety sign-off remain pending.

## Findings and disposition

| Severity                                 | Finding                                                                                                                                                                   | Mitigation / status                                                                                                                                                                                                                                                          |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **P0 — deployment decision**             | PR merge triggers automatic ARM64 production deployment including four database migrations; source alone cannot verify the actual helper/backup/runtime.                  | **OPEN**. Do not merge until operator validates the live preflight, backup repository, migration ledger, app/ERP health and feature flags below. No claim of a reversible SQL rollback.                                                                                      |
| **P1 — operational recovery**            | New functions, constraints and outbox trigger mean prior app artifacts may not be schema-compatible. Root helper explicitly refuses automatic rollback after changed SQL. | **OPEN — managed risk.** Keep an off-host predeploy database/media snapshot, forward-only repair runbook and qualified operator available. Never force an old executable against a migrated schema.                                                                          |
| **P1 — native alert config drift**       | Web UI can advertise Android alerts while worker is disabled or has different approved outlets.                                                                           | **FIXED in PR**. \`scripts/demo-env-parity.ts\` now also validates \`ANDROID_PUSH_ENABLED\` and exact \`ANDROID_PUSH_OUTLET_IDS\` parity in \`web.env\` and \`worker.env\`, using the pre-existing protected root helper's _before-migration_ gate. Both absent/off passes.  |
| **P1 — Play publication race**           | A protected reviewer could approve an internal draft while \`main\` advances or while the production site is still on another SHA.                                        | **FIXED in PR**. The Play draft workflow now checks public release readiness and exact SHA, then revalidates \`main\` and the bound approved artifact immediately before invoking Play; it additionally bounds versionCode arithmetic. Still manual internal **draft only**. |
| **P1 — B4 settlement operations**        | Dedicated restricted-billing recovery sweep and live Play account/RTDN/provider acceptance have no verified production evidence.                                          | **OPEN activation blocker.** Keep \`PLAY_BILLING_ENABLED=false\` and \`PLAY_KITCHEN_ENABLED=false\`; do not enable or advertise live Play purchases.                                                                                                                         |
| **P1 — B7 and Play operational testing** | No authenticated Play-installed, physically tested Android app, POS/KDS endurance, printers or full purchase/refund evidence.                                             | **OPEN Google Play distribution blocker**, not a reason to disable currently-authorized web commerce. Obtain evidence using \`b8-acceptance.template.json\`.                                                                                                                 |
| **P2 — live external evidence**          | The public health/assetlinks endpoint cannot independently certify local worker health, private SQL role, exact installed root helper or off-host snapshot restore.       | **OPEN**. Owner-controlled host read-only inspection is mandatory. Do not publish or paste secrets into PR, chat or logs.                                                                                                                                                    |

## Before-merge production checks (operator owned)

Execute on the real VPS in a read-only session. Do not disclose or print \`*.env\` contents, Google service accounts, database URLs, tokens, passwords, keystores or customer data.

\`\`\`bash
# 1. Runtime and root-owned helper are the expected generation; ERP untouched.

sudo /usr/local/sbin/menuminute-release --version # must print 7
/opt/menuminute/node24/bin/node -p 'process.versions.node + " " + process.arch'
systemctl is-active menuminute-web.service menuminute-worker.service
curl -fsS --max-time 8 http://127.0.0.1:3100/api/health/ready
curl -fsS -o /dev/null -w 'ERP_HTTP=%{http_code}\n' --max-time 8 http://127.0.0.1:3000/
sudo readlink -f /var/www/menuminute/current
sudo readlink -f /var/www/menuminute/worker-current

# 2. Off-host restic readiness without showing snapshots' private file contents.

sudo test -x /usr/local/sbin/menuminute-restic
sudo test "$(stat -c '%U:%a' /etc/menuminute/migration.env)" = 'root:600'
sudo /usr/local/sbin/menuminute-restic snapshots --json >/dev/null
command -v pg_dump; command -v pg_restore; command -v psql
sudo -u postgres psql -XAt -d menuminute -c \
'SELECT name FROM drizzle.foundation_migrations ORDER BY applied_at DESC LIMIT 5'

# 3. Review flag VALUES locally — never paste actual env/credentials anywhere.

# Confirm in web.env: PLAY_BILLING_ENABLED=false, PLAY_KITCHEN_ENABLED=false,

# ANDROID_PUSH_ENABLED=false (or absent).

# Confirm in worker.env: ANDROID_PUSH_ENABLED=false (or absent).

# Other live merchant/web flags (including Razorpay) should remain unchanged.
\`\`\`

Verify off-host restores are _actually recoverable_, rather than assuming that a successful snapshot listing proves recovery. Use a separate isolated restore target under the host's documented recovery procedure; **never restore over the live MenuMinute or ERP database**. Check free disk headroom, media access, PostgreSQL 17 and app/ERP coexistence. Confirm production currently records migration \`0125_tiffin_subscriptions\` as last applied (or determine and reconcile any divergence) _before_ assuming the proposed four migrations are purely append-only from live.

**Do not run the new candidate's \`autoactivate\` or migration program merely to test readiness.** The GitHub activation workflow's protected staging/eligibility check will perform its own source/version, checksum, environment, backup prerequisites and service health verification on the exact main release. Owner review must happen first because merge triggers that workflow automatically.

## After controlled merge (not executed in this audit)

1. Confirm the final candidate SHA has green 19/19 required CI and API35/API36 emulator smoke on the merged base, and no newly conflicting \`main\` commits.
2. Approve merge only after live preflight and a forward-recovery operator are ready. A merge changes \`main\` and triggers ARM64 build/publication/deployment. Do not circumvent the automatic backup or permission checks.
3. Verify exact released SHA and both web/worker symlinks, root helper's \`OFF_HOST_PREDEPLOY_BACKUP_VERIFIED\` and \`AUTOMATIC_MIGRATIONS_APPLIED\` events, PostgreSQL checksummed ledger, order flow and unchanged web Razorpay checkout. Verify public and loopback readiness and ERP health. Do not mark successful migration or deployment without logs from the real VPS/Actions.
4. Only then allow the separate Android signed upload-key candidate workflow on exact green current \`main\`. That candidate is NOT Play-installed or distributed by the signing action.
5. When the owner has verified protected GitHub environments and Play App Signing, the manual operator-approved workflow may create only an \`internal\` \`draft\`. Complete B4 license purchases/refunds and B7 real-device/financial/print acceptance before any broader Play rollout.

## Forward-only incident response

- If migrations have **not** started, stop at eligibility/staging and retain current production.
- If a migration fails, preserve the existing live web/worker and error evidence, do not rerun blind writes; examine the owner-managed checksummed ledger and the exact failing migration in an isolated environment. An individual file uses one transaction; earlier files may already be committed.
- If migration succeeds but the new app fails, **do not** force old symlinks or restore the database underneath live writers. The helper intentionally refuses an incompatible automatic rollback. Pause new writes as appropriate, preserve the full off-host snapshot and implement a reviewed, append-only _forward fix_ or a carefully controlled incident restore after data-loss analysis.
- Do not change ERP's Node, systemd, database, cache or proxy settings to recover MenuMinute. Every decision about existing Razorpay payments, Google Play entitlements and refunds must be reconciled from independent provider evidence.

**B9.1 conclusion:** Source hardening improves the integration path, but **merge is NOT yet authorized** without current live-helper, production flags, off-host restore and forward-recovery operator evidence. Source CI cannot substitute for those checks. Play distribution is an independent later decision.
