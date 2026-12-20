# Dependency advisory review

## Current policy (16 December 2026)

CI runs `pnpm audit --audit-level moderate --json` against the frozen dependency graph. Moderate, high and critical findings block the build. There are no advisory exceptions. A nonzero audit exit, invalid JSON, missing blocking counts or a nonzero blocking count also fails CI. Use `pnpm audit` and `pnpm audit --prod` without a severity filter to review low findings and distinguish production paths.

## Drizzle Kit and ESLint (16 December 2026)

- **Moderate** — [esbuild GHSA-67mh-4wv8-2f99](https://github.com/advisories/GHSA-67mh-4wv8-2f99) concerns the esbuild development server. Drizzle Kit 0.31.11 brings in `@esbuild-kit/esm-loader` and `@esbuild-kit/core-utils`. This path also appears in the production audit through Better Auth’s optional Drizzle Kit peer. Only `@esbuild-kit/core-utils@3.3.2` now uses Drizzle Kit’s existing esbuild 0.25.12 in place of 0.18.20. The worker and release tools retain esbuild 0.28.2.
- **Low** — [minimatch GHSA-3924-r96c-gp9w](https://github.com/advisories/GHSA-3924-r96c-gp9w) affects the matcher cache in 11.0.6 through 11.0.9. The existing TypeScript ESLint override moves from 11.0.8 to 11.0.13. The older [10.2.6 advisory](https://github.com/advisories/GHSA-g3hv-75wg-m249) no longer needs an exception either.
- **Withdrawn** — GitHub [withdrew the picomatch advisory](https://github.com/advisories/GHSA-fc5q-39xc-vjpf) on 18 November 2026. The temporary allowance and CI ignore flag have been removed. No picomatch version change was needed.

The loader override is outside its declared esbuild range. Check TypeScript transforms and `pnpm exec drizzle-kit check` when changing it. Remove the override once a stable Drizzle Kit release drops the legacy loader or resolves a patched copy. Retire the minimatch override when ESLint’s dependency tree resolves a patched version independently. Verify both audit scopes and run the native ARM64 checks before merging dependency changes.

## Remediated HIGH — cross-spawn (5 December 2026)

- **cross-spawn 7.1.0** — [GHSA-w3gc-668g-rf8f](https://github.com/advisories/GHSA-w3gc-668g-rf8f), command injection on Windows when the command is not a plain program name or path; patched in `>=7.1.1`. Reached only through development tooling (`eslint`, via `eslint-config-next`); it is not in the Next.js runtime and the Windows-only code path is not used on the Linux ARM64 production host or Linux CI.
- **Fix, not an exception:** the existing workspace override (`cross-spawn@7.0.6`) now resolves to **7.1.2** (7.1.1 is the first patched release; 7.1.2 additionally fixes a Gradle `%~dp0` regression introduced by 7.1.1's command quoting). The 7.1.0 → 7.1.2 source diff was reviewed: Windows `cmd.exe` escaping and `PATHEXT` handling only. The lockfile integrity matches the registry (`sha512-8BPK2r+s…`), and `minimumReleaseAgeExclude` follows the new version. `scripts/security/verify-advisory-exceptions.mjs` accepts the resulting audit with no new exception.

## Remediated MODERATE — semver ReDoS (16 December 2026)

- **semver 6.3.1 and 7.8.5** — [GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6), regular-expression denial of service in range parsing; patched in `>=6.3.2` and `>=7.8.6`. Reached only through build and test tooling (`@babel/core` via `styled-jsx`, `sharp`, `@vitest/coverage-v8`), not through any public diner input.
- **Fix, not an exception:** workspace overrides `semver@6.3.1: 6.3.2` and `semver@7.8.5: 7.8.6`, both same-major patch releases. The lockfile diff changes only these two packages' versions and integrity hashes. `pnpm audit` then reports no semver finding and `scripts/security/verify-advisory-exceptions.mjs` accepts the result with no new exception. Remove the overrides once parent packages resolve patched `semver` themselves.
