/**
 * Copy for the /tiffin sales page. Every claim maps to behaviour that exists in the product (see
 * docs/tiffin.md). Deliberately not claimed: live delivery tracking, rider assignment, online payment
 * processing, allergen or nutrition information, results, revenue or time-saved figures, testimonials.
 * Examples are labelled illustrative.
 */
export const tiffinPage = {
  seoTitle: "Tiffin Service Software: Weekly Menus, Bookings & Cooking Lists",
  seoDescription:
    "Publish your weekly tiffin menu, take lunch and dinner bookings before your cutoff, and open a cooking list each morning. Start free on MenuMinute.",
  eyebrow: "For tiffin services and home chefs",
  headline: "Run your tiffin business from one link.",
  intro:
    "Publish your weekly menu. Customers book lunch or dinner before your cutoff. You open one cooking list and know exactly what to make.",
  heroNote: "No app for customers to install. Free to start.",
  problems: {
    title: "Sound familiar?",
    items: [
      "Orders buried in a hundred chats.",
      "“Did she pay for this week or not?”",
      "Cooking 40 meals when only 34 were booked.",
      "Changing the menu for a holiday and telling everyone one by one.",
    ],
    closing:
      "MenuMinute puts your menu, bookings, cooking list and the payments you track in one place.",
  },
  steps: {
    title: "Three steps. No setup headache.",
    items: [
      {
        title: "Set your weekly menu",
        detail:
          "Choose what you offer for lunch and dinner each weekday. Mark holidays or change a single day.",
      },
      {
        title: "Customers book by link",
        detail:
          "They pick a meal and add-ons and choose pickup or delivery. You set the cutoff and, if you like, a cap on meals.",
      },
      {
        title: "Open your cooking list",
        detail:
          "See totals to prepare, what goes in each customer’s box, and the delivery route by area.",
      },
    ],
  },
  features: {
    title: "Built around how tiffin services actually run",
    items: [
      {
        title: "Weekly menus that change",
        detail:
          "Different meals for lunch and dinner, different days. Close a date for a holiday or swap the menu for a festival.",
      },
      {
        title: "Combos with optional add-ons",
        detail:
          "Fixed meal boxes with the items you write. Add extras like an extra roti. A bigger size is just another combo.",
      },
      {
        title: "Cutoff times and meal caps",
        detail:
          "Booking closes when you decide. Set a maximum and the meal shows sold out. You stop at the number you can cook.",
      },
      {
        title: "A cooking list you can print",
        detail:
          "Totals per combo and per dish, a packing list per customer, and a delivery route grouped by area. Share a read-only link with whoever packs or delivers.",
      },
      {
        title: "Regulars on a subscription",
        detail:
          "Give each regular a private link to skip or pause a meal before the cutoff. Meals are booked for them automatically up to a week ahead.",
      },
      {
        title: "A balance you control",
        detail:
          "Record the payments you receive and each meal is deducted. If someone runs low, the meal is still prepared and flagged so you decide what to do.",
      },
    ],
  },
  screens: {
    title: "See the real thing",
    note: "Actual MenuMinute screens from the public demo kitchen. Sample data, not real customers.",
    items: [
      {
        id: "tiffin-week",
        title: "Plan the week",
        detail: "Lunch and dinner for every day, holidays closed, one date changed.",
        alt: "MenuMinute weekly tiffin menu planner showing lunch and dinner combos for each day",
      },
      {
        id: "tiffin-booking",
        title: "Customers book from a link",
        detail: "No app and no account. They pick a meal and book before your cutoff.",
        alt: "Customer booking page showing the weekly tiffin menu and a booking form",
      },
      {
        id: "tiffin-job-card",
        title: "Cook from one list",
        detail: "Totals to prepare, then packing and route views you can print.",
        alt: "MenuMinute cooking list with prep totals for combos and dishes",
      },
    ],
    demoLabel: "Try the demo kitchen",
  },
  day: {
    title: "A day with MenuMinute",
    note: "Illustrative example. Not a customer story or a measured result.",
    stages: [
      {
        time: "Night before",
        detail: "Booking closes at the time you set. Your list is final.",
      },
      { time: "Morning", detail: "Open the cooking list. Cook from the totals." },
      {
        time: "Before dispatch",
        detail: "Print the packing list and the route sheet, or send the share link.",
      },
      {
        time: "Afterwards",
        detail: "Mark orders done. Next week’s menu is already published.",
      },
    ],
  },
  cookingList: {
    caption: "Illustrative example of a cooking list. Sample numbers, not real orders.",
    title: "Lunch · Prep totals",
    combos: [
      { name: "Veg thali", quantity: 12 },
      { name: "Mini meal", quantity: 8 },
    ],
    dishes: [
      { name: "Dal", quantity: 20 },
      { name: "Roti", quantity: 64 },
      { name: "Sabzi", quantity: 20 },
    ],
    addons: [{ name: "Extra roti", quantity: 6 }],
  },
  pricing: {
    title: "Start free. Pay only when you grow.",
    rows: [
      { label: "Weekly menus and combos", free: true, paid: true },
      { label: "Day-by-day booking", free: true, paid: true },
      { label: "Prep totals and packing list on screen", free: true, paid: true },
      { label: "Delivery route list", free: false, paid: true },
      { label: "Print and share links", free: false, paid: true },
      { label: "Subscribers and subscriptions", free: false, paid: true },
      { label: "Balance record for each subscriber", free: false, paid: true },
    ],
    freePrice: "₹0",
    paidPrice: "₹119 / month",
    paidPriceAlt: "$5 / month",
    footnote:
      "MenuMinute doesn’t take payments for you. You receive money the way you do now and record it here.",
  },
  trust: {
    title: "Your customers stay yours",
    items: [
      "Customer details are private to your outlet.",
      "Delivery addresses and phone numbers on bookings are erased 90 days after the meal date.",
      "The balance is your record. It isn’t an invoice or a payment service.",
    ],
  },
  faqs: [
    {
      question: "Do my customers need an app?",
      answer: "No. They open your link on any phone and book.",
    },
    {
      question: "Can customers pay online?",
      answer:
        "Not through MenuMinute. You collect payment the way you do today and record it in the balance.",
    },
    {
      question: "Do you track my delivery or assign riders?",
      answer:
        "No. You deliver yourself. MenuMinute gives you the route list grouped by area, with no live tracking.",
    },
    {
      question: "What if someone books after the cutoff?",
      answer: "They can’t. The meal closes at the time you set.",
    },
    {
      question: "What if I don’t have enough capacity?",
      answer: "Set a meal cap and the slot shows as sold out when it’s reached.",
    },
    {
      question: "What about GST?",
      answer:
        "Tiffin bookings don’t add tax to orders yet. If sales tax is switched on for your outlet, online booking pauses until that’s supported.",
    },
    {
      question: "Can I try it before paying?",
      answer:
        "Yes. The free plan covers weekly menus, combos and bookings. Subscriptions and printing come with the Ordering plan.",
    },
    {
      question: "Does it work in my language?",
      answer:
        "Menus use whatever text you write, so you can use any language. Customer phone numbers need the country code, like +91.",
    },
  ],
  finalCta: {
    title: "Cook what’s booked. Spend less time chasing.",
    note: "The free plan covers weekly menus, combos and bookings.",
  },
} as const;
