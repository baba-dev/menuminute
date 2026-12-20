// Single source of truth for documentation screenshots. `id` is referenced by src/content/docs.
export const VARIANTS = [
  {
    key: "desktop-light",
    theme: "light",
    viewport: { width: 1440, height: 900 },
    width: 1200,
    only: "all",
  },
  {
    key: "desktop-dark",
    theme: "dark",
    viewport: { width: 1440, height: 900 },
    width: 1200,
    only: "all",
  },
  {
    key: "mobile-light",
    theme: "light",
    viewport: { width: 390, height: 844 },
    width: 390,
    only: "all",
  },
];

const PUBLIC_MENU = "/m/demo-spice-route-kitchen-v2";
// The Tiffin demo outlet (ADR 033). `door: "tiffin"` signs in through the Tiffin door of /demo.
const TIFFIN_OUTLET = "demo-tiffin";
const TIFFIN_PUBLIC = "/m/demo-annapurna-home-kitchen-tiffin/week";

/** Opens the job card for the upcoming meal with the most meals, so the screenshot shows real totals. */
let busiestTarget;
function busiestJobCard(view) {
  return async (page) => {
    // The scan costs 14 job-card requests, which would trip the per-source rate limit if repeated for every
    // variant, so it runs once per capture process.
    busiestTarget ??= await page.evaluate(async (outlet) => {
      const menu = await (await fetch(`/api/tiffin/${outlet}/menu`)).json();
      const start = new Date(menu.outlet.today + "T00:00:00Z");
      let best = null;
      for (let offset = 0; offset < 7; offset++) {
        const day = new Date(start.getTime() + offset * 86400000).toISOString().slice(0, 10);
        for (const slot of ["lunch", "dinner"]) {
          const res = await fetch(`/api/tiffin/${outlet}/job-cards?date=${day}&slot=${slot}`);
          if (!res.ok) continue;
          const card = await res.json();
          if (!best || card.meals > best.meals) best = { day, slot, meals: card.meals };
        }
      }
      return best;
    }, TIFFIN_OUTLET);
    const target = busiestTarget;
    if (target && target.meals > 0) {
      const url = new URL(
        `/dashboard/tiffin/job-cards?date=${target.day}&slot=${target.slot}&view=${view}`,
        page.url()
      ).href;
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 120000 });
      await page.waitForTimeout(2500);
    }
  };
}
export const SHOTS = [
  { id: "demo-hub", path: "/demo", auth: false },
  { id: "public-menu", path: PUBLIC_MENU, auth: false, settle: 4500 },
  {
    id: "public-menu-dish",
    path: PUBLIC_MENU,
    auth: false,
    settle: 4500,
    // Scroll past the cover to the dish grid so the screenshot shows real dish cards.
    prepare: async (page) => {
      await page.evaluate(() => window.scrollTo(0, 1050));
      await page.waitForTimeout(2500);
    },
  },
  { id: "dashboard", path: "/dashboard", auth: true, settle: 5000 },
  { id: "menu-studio", path: "/dashboard/menu", auth: true, settle: 6000 },
  { id: "qr-studio", path: "/dashboard/qr-codes", auth: true, settle: 5000 },
  { id: "orders", path: "/dashboard/orders", auth: true, settle: 6000 },
  { id: "kitchen", path: "/kitchen", auth: true, settle: 6000 },
  { id: "floor", path: "/dashboard/floor", auth: true, settle: 5000 },
  {
    id: "reports",
    path: "/dashboard/reports",
    auth: true,
    settle: 5000,
    prepare: async (page) => {
      const range = page.getByRole("button", { name: "Last 30 Days" });
      if (await range.count())
        await range
          .first()
          .click({ timeout: 8000 })
          .catch(() => undefined);
      await page.waitForTimeout(3500);
    },
  },
  { id: "menu-import", path: "/dashboard/menu/import", auth: true, settle: 4500 },
  { id: "organization", path: "/dashboard/organization", auth: true, settle: 4500 },
  { id: "settings", path: "/dashboard/settings", auth: true, settle: 4500 },
  {
    id: "ember",
    path: "/dashboard",
    auth: true,
    settle: 5000,
    prepare: async (page) => {
      const open = page.getByLabel("Open Ember assistant");
      if (await open.count())
        await open
          .first()
          .click({ timeout: 8000 })
          .catch(() => undefined);
      await page.waitForTimeout(1500);
    },
  },
  { id: "tiffin-hub", path: "/dashboard/tiffin", auth: true, door: "tiffin", settle: 4500 },
  { id: "tiffin-week", path: "/dashboard/tiffin/week", auth: true, door: "tiffin", settle: 5500 },
  {
    id: "tiffin-combos",
    path: "/dashboard/tiffin/combos",
    auth: true,
    door: "tiffin",
    settle: 5000,
  },
  {
    id: "tiffin-job-card",
    path: "/dashboard/tiffin/job-cards",
    auth: true,
    door: "tiffin",
    settle: 4500,
    prepare: busiestJobCard("packing"),
  },
  {
    id: "tiffin-route",
    path: "/dashboard/tiffin/job-cards",
    auth: true,
    door: "tiffin",
    settle: 4500,
    prepare: busiestJobCard("route"),
  },
  { id: "tiffin-areas", path: "/dashboard/tiffin/areas", auth: true, door: "tiffin", settle: 4500 },
  { id: "tiffin-booking", path: TIFFIN_PUBLIC, auth: false, settle: 5000 },
];
