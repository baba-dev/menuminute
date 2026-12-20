/** Fixed identities of the single public demo tenant. Never derive these from request input. */
export const DEMO_IDS = {
  userId: "demo-owner",
  userEmail: "demo-owner@demo.menuminute.invalid",
  organizationId: "org-demo-outlet",
  outletId: "demo-outlet",
  menuId: "menu-demo-outlet",
  publicId: "demo-spice-route-kitchen-v2",
} as const;

/**
 * Fixed identities of the public Tiffin demo outlet (ADR 033, owner-approved 2026-12-04). A second,
 * separate tenant owned by the same shared `demo-owner`; never derived from request input.
 */
export const DEMO_TIFFIN_IDS = {
  organizationId: "org-demo-tiffin",
  outletId: "demo-tiffin",
  publicId: "demo-annapurna-home-kitchen-tiffin",
} as const;

export const DEMO_RESET_INTERVAL_MS = 30 * 60 * 1000;

/** True when the kill switch is on. Defaults to off: no demo behavior exists unless explicitly enabled.
 * Kept dependency-free so request guards never bundle the demo dataset. */
export function demoModeEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env["DEMO_MODE_ENABLED"] === "true";
}

/** Resets run on wall-clock boundaries (:00 and :30 UTC, which are also :00/:30 in IST) so the UI can show
 * an honest countdown without asking the server. */
export function nextDemoResetAt(nowMs: number): number {
  return (Math.floor(nowMs / DEMO_RESET_INTERVAL_MS) + 1) * DEMO_RESET_INTERVAL_MS;
}
