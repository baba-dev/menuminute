import { DEMO_TIFFIN_IDS } from "./ids";

/**
 * Sample business for the public Tiffin demo. Everything here is made-up sample data: no real people,
 * numbers or addresses, and no allergen, dietary or nutrition claims. The reset function
 * (app_private.reset_demo_tiffin_outlet) restores exactly this.
 */
export { DEMO_TIFFIN_IDS };

const TIMEZONE = "Asia/Kolkata";
const id = (name: string) => `demo-tiffin-${name}`;

export const DEMO_TIFFIN_SLOTS = [
  {
    id: id("slot-lunch"),
    kind: "lunch",
    startMinute: 720,
    endMinute: 840,
    cutoffMinutesBefore: 900,
    capacity: 40,
  },
  {
    id: id("slot-dinner"),
    kind: "dinner",
    startMinute: 1140,
    endMinute: 1260,
    cutoffMinutesBefore: 480,
    capacity: 30,
  },
] as const;

export const DEMO_TIFFIN_COMBOS = [
  {
    id: id("combo-home-thali"),
    name: "Home Thali",
    description: "Our everyday full meal, cooked fresh each morning.",
    priceMinor: 14000,
    items: [
      { label: "Dal", quantity: 1 },
      { label: "Steamed rice", quantity: 1 },
      { label: "Roti", quantity: 4 },
      { label: "Seasonal sabzi", quantity: 1 },
      { label: "Curd", quantity: 1 },
    ],
    addons: [
      { id: id("addon-extra-roti"), label: "Extra roti", priceMinor: 1000 },
      { id: id("addon-sweet"), label: "Sweet of the day", priceMinor: 2500 },
    ],
  },
  {
    id: id("combo-mini-meal"),
    name: "Mini Meal",
    description: "A lighter box for a smaller appetite.",
    priceMinor: 9000,
    items: [
      { label: "Dal", quantity: 1 },
      { label: "Steamed rice", quantity: 1 },
      { label: "Roti", quantity: 2 },
      { label: "Seasonal sabzi", quantity: 1 },
    ],
    addons: [{ id: id("addon-buttermilk"), label: "Buttermilk", priceMinor: 2000 }],
  },
  {
    id: id("combo-biryani-box"),
    name: "Sunday Biryani Box",
    description: "A Sunday special, made in small batches.",
    priceMinor: 18000,
    items: [
      { label: "Biryani", quantity: 1 },
      { label: "Raita", quantity: 1 },
      { label: "Salan", quantity: 1 },
    ],
    addons: [{ id: id("addon-sweet-sunday"), label: "Sweet of the day", priceMinor: 2500 }],
  },
  {
    id: id("combo-dinner-combo"),
    name: "Dinner Combo",
    description: "A simple dinner to finish the day.",
    priceMinor: 12000,
    items: [
      { label: "Roti", quantity: 3 },
      { label: "Dal tadka", quantity: 1 },
      { label: "Seasonal sabzi", quantity: 1 },
    ],
    addons: [{ id: id("addon-extra-roti-dinner"), label: "Extra roti", priceMinor: 1000 }],
  },
] as const;

/** weekday 0 = Sunday. */
export const DEMO_TIFFIN_WEEK: ReadonlyArray<{
  slot: "lunch" | "dinner";
  weekday: number;
  comboIds: readonly string[];
}> = [
  ...[1, 2, 3, 4, 5].map((weekday) => ({
    slot: "lunch" as const,
    weekday,
    comboIds: [DEMO_TIFFIN_COMBOS[0].id, DEMO_TIFFIN_COMBOS[1].id],
  })),
  { slot: "lunch", weekday: 6, comboIds: [DEMO_TIFFIN_COMBOS[0].id] },
  { slot: "lunch", weekday: 0, comboIds: [DEMO_TIFFIN_COMBOS[2].id] },
  ...[1, 2, 3, 4, 5, 6].map((weekday) => ({
    slot: "dinner" as const,
    weekday,
    comboIds: [DEMO_TIFFIN_COMBOS[3].id, DEMO_TIFFIN_COMBOS[1].id],
  })),
];

export const DEMO_TIFFIN_AREAS = [
  { id: id("area-koramangala"), name: "Koramangala" },
  { id: id("area-indiranagar"), name: "Indiranagar" },
  { id: id("area-hsr"), name: "HSR Layout" },
] as const;

type SampleBooking = {
  slot: "lunch" | "dinner";
  comboId: string;
  addonIds: string[];
  quantity: number;
  mode: "pickup" | "delivery";
  name: string;
  phone: string;
  areaId?: string;
  address?: string;
  notes?: string;
  deliveryNotes?: string;
  status: "pending" | "accepted";
};
const [thali, mini, biryani, dinner] = DEMO_TIFFIN_COMBOS;
const [koramangala, indiranagar, hsr] = DEMO_TIFFIN_AREAS;
const TEMPLATES: SampleBooking[] = [
  {
    slot: "lunch",
    comboId: thali.id,
    addonIds: [thali.addons[0].id],
    quantity: 3,
    mode: "delivery",
    name: "Asha Rao",
    phone: "+919800000101",
    areaId: koramangala.id,
    address: "12 Sample Lane, Koramangala",
    deliveryNotes: "Ring twice",
    status: "accepted",
  },
  {
    slot: "lunch",
    comboId: thali.id,
    addonIds: [],
    quantity: 2,
    mode: "delivery",
    name: "Ben Thomas",
    phone: "+919800000102",
    areaId: indiranagar.id,
    address: "7 Example Road, Indiranagar",
    status: "accepted",
  },
  {
    slot: "lunch",
    comboId: mini.id,
    addonIds: [mini.addons[0].id],
    quantity: 1,
    mode: "pickup",
    name: "Chitra Nair",
    phone: "+919800000103",
    status: "pending",
  },
  {
    slot: "lunch",
    comboId: thali.id,
    addonIds: [thali.addons[1].id],
    quantity: 1,
    mode: "delivery",
    name: "Dev Menon",
    phone: "+919800000104",
    areaId: hsr.id,
    address: "3 Demo Street, HSR Layout",
    notes: "Less spicy please",
    status: "pending",
  },
  {
    slot: "lunch",
    comboId: mini.id,
    addonIds: [],
    quantity: 4,
    mode: "pickup",
    name: "Esha Kulkarni",
    phone: "+919800000105",
    status: "accepted",
  },
  {
    slot: "lunch",
    comboId: biryani.id,
    addonIds: [biryani.addons[0].id],
    quantity: 2,
    mode: "delivery",
    name: "Farhan Ali",
    phone: "+919800000106",
    areaId: koramangala.id,
    address: "21 Sample Lane, Koramangala",
    status: "accepted",
  },
  {
    slot: "dinner",
    comboId: dinner.id,
    addonIds: [dinner.addons[0].id],
    quantity: 2,
    mode: "delivery",
    name: "Gita Iyer",
    phone: "+919800000107",
    areaId: indiranagar.id,
    address: "9 Example Road, Indiranagar",
    status: "accepted",
  },
  {
    slot: "dinner",
    comboId: mini.id,
    addonIds: [],
    quantity: 1,
    mode: "pickup",
    name: "Hari Prasad",
    phone: "+919800000108",
    status: "pending",
  },
  {
    slot: "dinner",
    comboId: dinner.id,
    addonIds: [],
    quantity: 3,
    mode: "delivery",
    name: "Isha Shah",
    phone: "+919800000109",
    areaId: hsr.id,
    address: "15 Demo Street, HSR Layout",
    status: "accepted",
  },
];

/** Weekday (0 = Sunday) of the outlet-local calendar date `offset` days from `now`. */
function weekdayOf(now: Date, offset: number): number {
  const local = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(now.getTime() + offset * 86_400_000));
  return new Date(`${local}T00:00:00Z`).getUTCDay();
}

export type DemoTiffinBaseline = ReturnType<typeof buildDemoTiffinBaseline>;

/**
 * `now` only decides which upcoming day each sample booking lands on (the first of the next 7 days on
 * which the combo is on the weekly menu for that meal), so the job card always has tomorrow-ish work.
 */
export function buildDemoTiffinBaseline(now: Date = new Date()) {
  const bookings = TEMPLATES.map((template, index) => {
    let dayOffset = 1 + (index % 3);
    for (let tries = 0; tries < 7; tries++, dayOffset = dayOffset === 7 ? 1 : dayOffset + 1) {
      const weekday = weekdayOf(now, dayOffset);
      if (
        DEMO_TIFFIN_WEEK.some(
          (w) =>
            w.slot === template.slot &&
            w.weekday === weekday &&
            w.comboIds.includes(template.comboId)
        )
      )
        break;
    }
    return { ...template, dayOffset };
  });
  return {
    outlet: {
      name: "Annapurna Home Kitchen",
      description:
        "Home-cooked tiffin meals for lunch and dinner. A sample business for the MenuMinute public demo.",
      city: "Bengaluru",
    },
    slots: DEMO_TIFFIN_SLOTS,
    combos: DEMO_TIFFIN_COMBOS,
    week: DEMO_TIFFIN_WEEK,
    areas: DEMO_TIFFIN_AREAS,
    bookings,
  };
}
