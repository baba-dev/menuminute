# Development contract

Brand handoff: see [docs/brand-assets.md](docs/brand-assets.md) for approved SVG logo sources, single-play/theme-replay header motion, usage rules, and the PWA asset deferral. Do not use illustration-board QR samples for live QR URLs.

Read this file before changing the repository. The working repository name is MenuMinute;
the product planning context is Food Minutes. Do not rename the product incidentally.

## Source of truth

- Read `docs/architecture.md`, `docs/domain-invariants.md`, and the relevant domain guide.
- For any production, release, monitoring or migration work, read `docs/production-runbook.md` first;
  `docs/deployment-actions.md` records previous deployments and `docs/automatic-migration-deployment.md`
  defines the current (helper v7) unattended migration/backup contract.
  Recorded live host state takes precedence over older proposed layouts or local CI defaults.
- `docs/decisions.md` records approved decisions. Where code and a decision disagree, check the decision's status and `docs/product-roadmap.md` for what is actually built.
- Read `docs/product-requirements.md` for approved hierarchy, roles, fulfillment, currencies and expiry.
  USD/INR restrict platform subscription billing only; outlet transactions use supported local currencies.
- `docs/implementation-plan.md` separates existing behavior from future acceptance gates.
- Phase 4: read `docs/orchestration/phase-4.md`, `docs/orchestration/phase-4-acceptance.md`,
  and `docs/orchestration/phase-4-ops-evidence.md`. A merged PR or successful CI does not
  close operator-backed host, restored SQL+private media, off-host alerts or ERP coexistence gates.
- Production targets **Linux ARM64/aarch64**, Ubuntu 24.04.4 LTS on the shared Oracle ERP
  server: 4 visible ARM cores, 23 GiB RAM, 72 GB root filesystem. See
  `docs/server-inventory.md` for the dated audit, constraints and outstanding launch inputs.
  Initial live deployment was verified on 2026-10-16; do not infer the deployed SHA from current main.
- Build/test native dependencies on Linux ARM64; never deploy AMD64 node_modules or artifacts.
  Do not use `/usr/bin/node` for production MenuMinute: isolated `/opt/menuminute/node24/bin/node`
  is required, preserving ERP's Node 20. Live media is local at `/var/lib/menuminute/media`;
  Cloudflare R2 is encrypted backup storage, not the live media origin.
  Protect the existing ERP; infrastructure changes require a reviewed coexistence/rollback plan.

## Required boundaries

- Keep Next.js route handlers and Server Actions thin; enforce authorization in services.
- Use PostgreSQL + Drizzle/pg, BullMQ and two Redis workloads (the stack already in place).
- PostgreSQL owns durable business state. Redis is not an order ledger or authorization authority.
- Check current membership and outlet scope; never infer a private tenant from a demo/default.
- Database transactions must atomically persist business changes and outbox intent.
- Use idempotent consumers and durable reconciliation; do not claim exactly-once delivery.
- Validate all untrusted API, job and AI inputs. Never trust client prices or entitlements.
- Keep AI/media processing off the ordering request path. No autonomous AI publishing.
- Never invent ingredients, allergen safety or dietary claims.

## Implementation workflow

1. Inspect the actual files, tests, environment schema and lockfile; record baseline failures.
2. State the affected invariant, intended behavior, failure behavior and acceptance evidence.
3. Implement one complete slice with explicit migration and rollback considerations.
4. Select compatible stable dependency versions and pin reproducibly. Review package provenance,
   maintenance, license and native Linux ARM64 support; do not blindly install latest versions.
5. Test changed invariants against real PostgreSQL/Redis when that infrastructure lands.
6. Update current-status documentation when behavior changes; distinguish implemented from planned.
7. Report exact commands, results and limitations. Never describe docs as deployed infrastructure.

## Verification

- Documentation-only: formatting for changed Markdown, relative links and `git diff --check`.
- Runtime: lint, typecheck, relevant tests and production build; execute end-to-end tests for
  affected workflows. Follow `docs/testing-strategy.md` for migration and ordering gates.
- Use frozen-lockfile installs. Do not regenerate migrations merely to start the app.
- No `db:push` against production, secret logging or destructive migrations. Production demo seed is
  forbidden **except** the single, owner-approved public demo tenant defined in
  [Public demo exception](#public-demo-exception) below; `scripts/db-seed.ts` itself stays non-production.
- Don't weaken checks to hide failures. Keep unrelated fixes separate and report baseline issues.
- Never request or print production credentials in commits, fixtures, logs or PR descriptions.
- Public browsing and local tests must not trigger paid providers or production order submissions.

## Production change ownership

- A PR merge is **not by itself** a deployment. Final native ARM64 CI on the latest SHA (all four lanes and aggregate gate), artifact
  digest, the configured production environment gate, ERP/readiness checks and migration
  compatibility are required. With the one-time root-installed helper (v7; the deploy workflow checks `--version`), the approved continuous
  path accepts append-only checksummed SQL migrations after a newly verified encrypted off-host
  backup, without per-SHA approval; missing prerequisites or failed SQL stop deployment.
- Deploy **only** the reviewed full 40-character SHA, with consistent `current` and `worker-current`
  symlinks; worker and web must share exact storage configuration. Existing manually installed release
  must not be overwritten by optional Actions staging helper or misidentified as helper-staged.
- Never edit ERP `/var/www/bababuilds-erp`, root PM2, port 3000, `/usr/bin/node`, Nginx ERP
  vhost/certificate, or shared firewall as a side effect. Capture ERP HTTP 200 before/after changes.
- Never print or paste `/etc/menuminute/*.env`, R2 credentials, keys or restic password. Document
  outstanding live merchant media and backup/alert verification honestly. Automatic SQL execution
  uses the isolated migration owner, never web/worker credentials or GitHub-hosted DB secrets.

## Delivery

Use small reviewable PRs. Include behavior, migration requirements, evidence and risks.
A documentation approval is not proof that implementation gates passed. Merging and production
release follow the task's authorization and the acceptance gates; do not deploy unfinished slices.

## Development orchestration

Read `docs/orchestration/README.md` before taking implementation work. Use a linked work-package
issue with one named implementer, explicit dependencies and reserved write paths. Shared schema,
lockfile, auth, layout and CI changes have one writer at a time. Publish producer contracts before
parallel consumers; use isolated checkouts and supply the completion handoff. Logical lane ownership
does not replace service authorization or independent review. See the orchestration ownership map,
architecture contracts and delivery process for exact rules.

## Continuous delivery invariants

PRs may test packaging but cannot publish, receive production secrets, or activate.
The main publisher consumes the exact verified CI artifact and records the source
CI run ID and full SHA in the handoff; never trust the downstream
`workflow_run.head_sha` as the source identity. Staging uses the
`production-staging` environment and is **not** a live deployment. Only an
eligible activation job uses the `production` environment and advertises
https://food.bababuilds.com. Unattended schema deployment requires reviewed helper v7 installed
root-owned, append-only historical migration validation, a fresh verified off-host backup
before new SQL, and the latest main SHA immediately before cutover. The helper must verify both service users, source archive and paired
runtime identities. Public-readiness release identity must equal the candidate
SHA. A failed public check may restore only a verified schema-compatible
application release, never SQL or customer data. Preserve GitHub Environment
protections; a configured required reviewer remains an explicit operator gate.

## Public demo exception

Approved by the owner on 2026-10-31 ([ADR 022](docs/decisions.md), runbook [docs/demo.md](docs/demo.md)).
This is the **only** permitted production demo data. It supersedes the blanket "no production demo
seed" rule solely under these conditions; any deviation reverts to the prohibition:

- **Two fixed tenants**: user `demo-owner`, `org-demo-outlet`, `demo-outlet`, public id
  `demo-spice-route-kitchen-v2`, and (owner-approved 2026-12-04, [ADR 033](docs/decisions.md)) a separate
  Tiffin demo tenant `org-demo-tiffin`, `demo-tiffin`, public id `demo-annapurna-home-kitchen-tiffin`, owned
  by the same shared `demo-owner`; both flagged `is_demo_data`. No other tenant is ever flagged, seeded or reset
  by demo code. Demo identifiers are constants in `src/modules/demo/ids.ts` and `baseline.ts`, never request
  input. The Tiffin demo is provisioned by `scripts/demo-provision-tiffin.ts` (operator, migration-owner URL,
  `ALLOW_DEMO_PROVISION=true`, after a verified backup) and reset by `app_private.reset_demo_tiffin_outlet(jsonb)`
  (migration 0130, worker only, hardcoded ids, refuses unless `is_demo_data`). Its Ordering grant is
  `provision_demo_tiffin()` (migration-owner only) and covers `org-demo-tiffin` alone. Tiffin customers,
  subscriptions and the append-only ledger are **never** part of the demo: the guard blocks their routes and the
  reset fails loudly if the demo outlet ever holds any.
- **Provisioning** is an explicit operator action: `scripts/demo-provision.ts` with the isolated
  migration-owner URL and `ALLOW_DEMO_PROVISION=true`, after a verified backup. It is never run by
  CI, the web process, the worker or an automatic migration. `scripts/db-seed.ts` remains non-production.
- **Reset** is `app_private.reset_demo_outlet(jsonb)` (migration 0059): `SECURITY DEFINER`, hardcoded
  to the demo ids, refuses unless the outlet is `is_demo_data`, executable only by `menuminute_worker`.
  The worker runs it every 30 minutes only when `DEMO_MODE_ENABLED=true` (default false = kill switch).
- **Demo kitchen and entitlements** (owner-approved 2026-10-31): `app_private.provision_demo_ops()`
  (migration 0060) enables the demo outlet's kitchen, routes its dishes and grants `ordering.new` and
  `kitchen.new` for ten years. This is a deliberate demo-only bypass of the Kitchen Pro pilot gate and
  the normal grant control plane. It is hardcoded to the demo ids, refuses unless `is_demo_data`, and
  is executable by the migration owner only (never `menuminute_app`, `menuminute_worker` or
  `menuminute_billing`). No other outlet may ever be activated this way.
- **Never reset or modified by demo code**: the immutable POS ledger, the append-only Tiffin ledger, audit
  trail, AI spend accounting, identity/sessions, entitlements and billing. The demo outlets never enable POS or
  billing.
- **Isolation**: the demo actor must not receive a super-admin, other-tenant or billing capability; a new
  outlet/organization-scoped table must be added to the reset function or to the preserved list in
  `tests/demo-reset.test.ts`, which fails otherwise.
- **No outbound effects**: no email, payment-provider call or paid AI beyond the dedicated demo budget.
- Demo dish data is **sample data** (`verified:false`, no free-from claims); it must never be presented
  as verified allergen or nutrition information.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
