import type { HelpArticle } from "./contracts";

export const ownerArticles: HelpArticle[] = [
  {
    id: "getting-started",
    slug: "getting-started",
    audience: "owner",
    category: "Restaurant Setup",
    title: "Getting Started with MenuMinute in 5 Minutes",
    subtitle:
      "A quick, step-by-step walkthrough to setting up your restaurant and publishing your first digital menu.",
    summary:
      "Welcome to MenuMinute! Setting up your dining room takes just five minutes. You do not need any special technical knowledge—just your restaurant name, your logo, and your love for great food.",
    readTimeMinutes: 4,
    difficulty: "Quick 2-min Guide",
    lastUpdated: "2026-10-31",
    keywords: [
      "getting started",
      "setup",
      "onboarding",
      "register",
      "currency",
      "hours",
      "profile",
    ],
    heroImage: {
      src: "/brand/onboarding-wizard/welcome-hero-desktop-light.webp",
      alt: "MenuMinute permanent tabletop QR system and digital menu presentation",
      caption:
        "Your digital dining room comes to life with permanent tabletop QR codes and instant live updates.",
    },
    quickSteps: [
      "Sign in to your restaurant workspace from any phone, tablet, or laptop.",
      "Enter your restaurant name, upload your brand logo, and select your local currency.",
      "Save your weekly opening and closing hours so diners know when you are open.",
      "Open Menu Studio to add your very first dishes and appetizers.",
      "Download and print your permanent tabletop QR stickers.",
    ],
    visualMockup: {
      type: "dish-card",
      caption: "Your digital storefront comes to life within minutes of signing up.",
      altText: "Preview of initial restaurant setup with dish card and branding",
    },
    sections: [
      {
        id: "profile-and-currency",
        title: "1. Create Your Restaurant Profile & Select Currency",
        content: [
          "When you first log in, you will be invited to enter your restaurant name, location, and upload your brand logo. Your logo appears prominently at the top of every diner's phone screen when they scan your tables.",
          "Choosing your currency: Select your local currency (such as INR, USD, EUR, GBP, AUD, or AED) during setup. MenuMinute handles all prices in your restaurant's native currency with clean, accurate decimal formatting.",
        ],
        steps: [
          {
            stepNumber: 1,
            title: "Open Outlet Settings",
            description:
              "Click on 'Settings' in your left sidebar or press Ctrl+K and choose 'Outlet Profile'.",
            highlightAction: "Settings > Outlet Profile",
          },
          {
            stepNumber: 2,
            title: "Upload Your Restaurant Logo",
            description:
              "Choose a crisp square or circular image of your logo. High-contrast logos look gorgeous on mobile screens.",
          },
          {
            stepNumber: 3,
            title: "Set Business Hours",
            description:
              "Specify your opening and closing times for each day of the week so guests see your active service schedule.",
          },
        ],
        callout: {
          type: "hospitality",
          title: "First Impressions Matter",
          text: "A bright, high-resolution logo helps diners immediately recognize your brand the moment they sit down and scan the table.",
        },
      },
      {
        id: "workspace-tour",
        title: "2. Your Workspace Tour",
        content: [
          "The MenuMinute dashboard is designed to be calm, clean, and distraction-free, especially during a packed Friday dinner rush.",
          "On the left navigation bar, you have instant access to: Menu Studio (for drafting dishes), QR Codes (for printing table stickers), Live Orders (for tracking incoming requests), Kitchen Display (for kitchen prep staff), and Reports (for your daily shift sales).",
          "You can press Ctrl+K at any moment to open the Command Palette and jump directly to any page in seconds.",
        ],
        callout: {
          type: "delight",
          title: "Keyboard Shortcuts for Busy Shifts",
          text: "Pressing Ctrl+K lets floor managers find orders, toggle sold-out items, or ask questions in a single keystroke.",
        },
      },
    ],
    faqs: [
      {
        question: "Can I run multiple restaurant locations from one account?",
        answer:
          "Yes! You can manage multiple outlets under your organization account. Each location can have its own independent menu, currency, operating hours, and staff.",
      },
      {
        question: "Do I need special hardware to run MenuMinute?",
        answer:
          "Not at all. MenuMinute works beautifully on any modern device you already have—iPads, Android tablets, laptops, or even your smartphone.",
      },
    ],
    dashboardLink: {
      label: "Open Restaurant Settings",
      href: "/dashboard/settings",
    },
    relatedArticleSlugs: ["menu-studio", "qr-codes-and-tables", "ai-menu-import"],
  },
  {
    id: "menu-studio",
    slug: "menu-studio",
    audience: "owner",
    category: "Menu Creation",
    title: "Menu Studio: Crafting & Publishing Digital Menus",
    subtitle:
      "Design mouthwatering digital menus with categories, modifiers, dietary badges, and one-click publishing.",
    summary:
      "Menu Studio gives you total creative control over your dishes. Organize your items into categories, add mouthwatering photos, configure add-ons, and publish updates instantly without ever re-printing paper menus.",
    readTimeMinutes: 6,
    difficulty: "Comprehensive",
    lastUpdated: "2026-10-31",
    keywords: [
      "menu studio",
      "dishes",
      "categories",
      "pricing",
      "modifiers",
      "allergens",
      "vegan",
      "halal",
      "publish",
    ],
    heroImage: {
      src: "/brand/menu-studio/recipe-atelier/hero-desktop-light.webp",
      alt: "Menu Studio dish crafting workspace",
      caption:
        "Craft appetizing dishes with portion sizes, preparation choices, and dietary badges.",
    },
    quickSteps: [
      "Click '+ New Category' (e.g., Starters, Wood-Fired Pizzas, Signature Drinks, Desserts).",
      "Click '+ Add Dish' inside any category and write an inviting, sensory description.",
      "Add variations (e.g., Regular, Large) and optional add-ons (e.g., Extra Truffle Glaze).",
      "Tag dietary highlights (Vegetarian, Vegan, Halal, Gluten-Free) and flag common allergens.",
      "Review your changes in the Live Preview and hit 'Publish Menu'.",
    ],
    visualMockup: {
      type: "dish-card",
      caption:
        "Interactive dish cards show appetizing imagery, dietary icons, and portion pricing.",
      altText: "Dish card showing title, description, price, and dietary tags",
    },
    sections: [
      {
        id: "organizing-categories",
        title: "1. Organizing Categories & Dishes",
        content: [
          "Great menus are effortless for hungry guests to navigate. Group your dishes into logical categories such as 'Appetizers', 'Wood-Fired Pizzas', 'Signature Drinks', or 'Chef Specials'.",
          "You can drag and reorder categories and dishes to arrange them in the exact order you want diners to explore them on their phones.",
        ],
        steps: [
          {
            stepNumber: 1,
            title: "Create Categories",
            description:
              "Click '+ New Category' at the top of Menu Studio and give it a clear, appetizing name.",
            highlightAction: "Menu Studio > + New Category",
          },
          {
            stepNumber: 2,
            title: "Add Dish Details",
            description:
              "Enter the dish title, an inviting description of fresh ingredients, and the price.",
          },
          {
            stepNumber: 3,
            title: "Upload Food Photos",
            description:
              "Attach a delicious photo. Dishes with vibrant photography consistently see higher customer orders!",
          },
        ],
        callout: {
          type: "hospitality",
          title: "Sensory Descriptions Sell",
          text: "Highlight textures and cooking techniques like 'slow-braised', 'crisp wood-fired crust', or 'hand-whipped ricotta'.",
        },
      },
      {
        id: "modifiers-and-addons",
        title: "2. Variations, Modifiers & Add-ons",
        content: [
          "Give your diners the freedom to customize their meals without burdening your servers with messy handwritten notes.",
          "Required Choices (Variations): Use these when a customer must choose one option (e.g. Portion Size: Small / Medium / Large, or Pasta Type: Penne / Spaghetti / Rigatoni).",
          "Optional Extras (Add-ons): Use these for delicious extras that increase your average order value (e.g. Extra Avocado +$2.50, Add Truffle Butter +$3.00, House Hot Sauce on the side).",
        ],
      },
      {
        id: "dietary-and-allergens",
        title: "3. Dietary Badges & Allergen Safety",
        content: [
          "Customers with dietary requirements love digital menus! You can highlight items with clean, verified badges: Vegetarian, Vegan, Halal, Gluten-Free, and Dairy-Free.",
          "You can also flag common allergens (such as Peanuts, Tree Nuts, Shellfish, Soy, or Eggs) so guests can dine with total confidence.",
        ],
        callout: {
          type: "pitfall",
          title: "Kitchen Safety Priority",
          text: "Never guess allergen flags. Always verify ingredients with your head chef before tagging a dish allergen-free.",
        },
      },
      {
        id: "draft-vs-published",
        title: "4. The Safety of Draft vs Published Menus",
        content: [
          "In MenuMinute, your edits are saved as a private Draft first. Think of this as your private chef notebook: you can tweak prices, prepare seasonal dishes, or adjust descriptions during service without altering what active diners see on their phones.",
          "When you are ready, simply click 'Publish Changes'. Guests opening or refreshing your menu will see the published changes when their connection is available.",
        ],
      },
    ],
    faqs: [
      {
        question: "If I change a price or add a dish, do I have to re-print my QR codes?",
        answer:
          "Usually not. A QR for an active menu connection continues to work after menu updates; allow for normal network and browser refresh times.",
      },
      {
        question: "Can I temporarily hide a dish that is out of ingredients?",
        answer:
          "Open Dish Availability from your restaurant dashboard, then select the item you need to mark sold out. You can restore it when it is available again.",
      },
    ],
    dashboardLink: {
      label: "Open Menu Studio",
      href: "/dashboard/menu",
    },
    relatedArticleSlugs: ["ai-menu-import", "qr-codes-and-tables", "live-orders-and-service"],
  },
  {
    id: "ai-menu-import",
    slug: "ai-menu-import",
    audience: "owner",
    category: "Menu Creation",
    title: "AI Menu Import: Turn Paper Menus into Digital Catalogs",
    subtitle: "Photograph your existing paper menu to create a private draft of your digital menu.",
    summary:
      "Save hours of typing! Upload clear pictures (up to 12 per import) of your existing printed menu. MenuMinute's scanner reads your categories, dishes, descriptions, and prices into a draft for you to review and approve.",
    readTimeMinutes: 5,
    difficulty: "Beginner Friendly",
    lastUpdated: "2026-10-31",
    keywords: ["ai import", "ocr", "scan menu", "photo upload", "menu digitizer"],
    heroImage: {
      src: "/brand/menu-studio/recipe-atelier/dish-workspace-illustration.webp",
      alt: "AI Menu Import scanning workflow",
      caption: "Review extracted menu items before adding them to your private draft.",
    },
    quickSteps: [
      "Navigate to Menu Studio and click 'Import Menu'.",
      "Upload high-quality JPEG, PNG or WebP photos of your existing paper menu, or a PDF (each page is converted to a photo in your browser; up to 12 pages in total).",
      "Wait for the import to finish. Larger or harder-to-read menus may take longer.",
      "Review the parsed items in the visual side-by-side editor.",
      "Accept and merge the items into your draft menu with one click.",
    ],
    visualMockup: {
      type: "dish-card",
      caption: "Turn physical paper menus into clean, organized digital dishes in seconds.",
      altText: "Visual of scanned paper menu being transformed into digital cards",
    },
    sections: [
      {
        id: "capturing-menu-photos",
        title: "1. Taking Great Menu Photos for Best Results",
        content: [
          "The clearer your photograph, the more accurately our scanner can read prices and dish names.",
          "Ensure bright, even lighting without harsh reflections or heavy shadows falling across the page.",
          "Keep the camera steady and parallel to the menu surface to avoid angled distortion.",
          "If your paper menu has multiple folds or pages, take a separate photo of each page.",
        ],
        callout: {
          type: "hospitality",
          title: "Have a designer PDF?",
          text: "Choose the PDF with “Choose photos”. Each page is converted to a photo in your browser and counts toward the 12-page limit. Password-protected PDFs must be unlocked first, and a PDF over 25 MB or 12 pages should be split or exported smaller.",
        },
      },
      {
        id: "reviewing-candidates",
        title: "2. Reviewing the Parsed Candidate Draft",
        content: [
          "MenuMinute never publishes imported items automatically. Your restaurant reputation is paramount, so the scanner always prepares a private Candidate Draft for your review.",
          "In the review screen, you can verify dish names, adjust descriptions and prices, and confirm every entry against your photo. Dietary and allergen details are never read from a photo, so add them yourself in Menu Studio.",
          "Once you are satisfied, click 'Accept Items' to import them directly into your Menu Studio draft.",
        ],
      },
    ],
    faqs: [
      {
        question: "Does the AI scanner understand multi-column menus and handwritten specials?",
        answer:
          "It handles multi-column layouts very well. For handwritten specials, neat handwriting is usually recognized, but you can easily correct any unrecognized words in the review screen.",
      },
      {
        question: "Can I import a menu in a non-English language?",
        answer:
          "Yes! The scanner supports menus in numerous languages including Spanish, French, German, Italian, Arabic, Hindi, Japanese, and more.",
      },
    ],
    dashboardLink: {
      label: "Try Menu Import",
      href: "/dashboard/menu",
    },
    relatedArticleSlugs: ["menu-studio", "qr-codes-and-tables"],
  },
  {
    id: "qr-codes-and-tables",
    slug: "qr-codes-and-tables",
    audience: "owner",
    category: "Table Setup",
    title: "QR Studio & Tabletop Press: Printing Permanent QR Codes",
    subtitle:
      "Generate beautiful, branded tabletop QR codes and stickers that never expire or need re-printing.",
    summary:
      "MenuMinute's QR Studio lets you create table-specific or whole-restaurant QR codes. Customize colors, add your restaurant name, and download print-ready sheets for table tents, stickers, or acrylic standees.",
    readTimeMinutes: 5,
    difficulty: "Beginner Friendly",
    lastUpdated: "2026-10-31",
    keywords: [
      "qr codes",
      "table qr",
      "table stickers",
      "tabletop press",
      "print menu",
      "permanent qr",
    ],
    heroImage: {
      src: "/brand/qr-studio/tabletop-press/hero-desktop-light.webp",
      alt: "Permanent tabletop QR codes and print templates",
      caption:
        "Permanent tabletop QR stickers ensure your dining room never has to re-print codes when prices change.",
    },
    quickSteps: [
      "Open 'QR Codes' from your dashboard sidebar.",
      "Select your QR type: Table-Specific (e.g. Table 1, Table 2) or General Entrance.",
      "Choose a print design, QR color and typography using the available QR Studio controls.",
      "Preview the standee layout on screen.",
      "Click 'Download Print Sheet' (PDF or high-res PNG) and print for your tables.",
    ],
    visualMockup: {
      type: "qr-card",
      caption: "Branded tabletop standee cards guide diners to scan with their camera.",
      altText: "Preview of tabletop QR standee with table number and instructions",
    },
    sections: [
      {
        id: "why-permanent-qr",
        title: "1. Why MenuMinute QR Codes are Permanent",
        content: [
          "A MenuMinute QR points to a saved menu connection, rather than a fixed list of dishes. Updating the menu does not change the QR while that connection remains active.",
          "Menu changes do not require a new QR print while the same QR destination remains active. Replacing or deleting a table QR may require a new print.",
        ],
      },
      {
        id: "table-vs-entrance",
        title: "2. Table-Specific vs General Entrance QR Codes",
        content: [
          "Table-Specific QRs (Recommended for Dine-in): When a diner scans 'Table 4', the menu automatically knows their table number. When they place an order or request assistance, your kitchen and waitstaff see 'Table 4' immediately.",
          "General QRs (Ideal for Entrance & Counter Pickup): Perfect for window displays, bar counters, or takeout counters where guests pick up orders themselves.",
        ],
        steps: [
          {
            stepNumber: 1,
            title: "Choose Table Range",
            description: "Enter your starting and ending table numbers (e.g. Tables 1 to 25).",
            highlightAction: "QR Studio > Table Numbers",
          },
          {
            stepNumber: 2,
            title: "Select Theme & Typography",
            description: "Choose a design that complements your dining room aesthetic.",
          },
          {
            stepNumber: 3,
            title: "Export Print Sheet",
            description:
              "Preview your print layout and choose an available export format before printing.",
          },
        ],
        callout: {
          type: "hospitality",
          title: "Matte Lamination Tip",
          text: "Apply a matte lamination coating to your table stickers. Matte surfaces prevent annoying glare under bright restaurant lighting, making camera scanning instantaneous.",
        },
      },
    ],
    faqs: [
      {
        question: "What size should I print the QR stickers?",
        answer:
          "For dining tables, a square sticker between 6 cm x 6 cm (2.5 inches) and 9 cm x 9 cm (3.5 inches) is ideal. Diners can comfortably scan it from their seats without standing up.",
      },
      {
        question: "What if a customer accidentally spills liquid on the sticker?",
        answer:
          "If you use waterproof synthetic vinyl stickers or acrylic table tents, spills wipe right off! Even if slightly scratched, high error-correction QR codes remain fully readable.",
      },
    ],
    dashboardLink: {
      label: "Open QR Studio",
      href: "/dashboard/qr-codes",
    },
    relatedArticleSlugs: ["getting-started", "menu-studio", "table-floor-matrix"],
  },
  {
    id: "kitchen-display-system",
    slug: "kitchen-display-system",
    audience: "owner",
    category: "Kitchen Operations",
    title: "Kitchen Pro: Managing Kitchen Orders",
    subtitle:
      "Streamline your kitchen ticket workflow, reduce wait times, and eliminate messy paper order slips.",
    summary:
      "Kitchen Pro shows incoming kitchen work for each assigned station. Staff complete their own tasks, and an authorized person does the Final Check and releases the whole order when all stations finish.",
    readTimeMinutes: 6,
    difficulty: "Comprehensive",
    lastUpdated: "2026-10-31",
    keywords: [
      "kitchen display",
      "kds",
      "kitchen pro",
      "tickets",
      "bump bar",
      "cook station",
      "prep timer",
    ],
    heroImage: {
      src: "/brand/orders/service-counter/ticket-stack.webp",
      alt: "Kitchen Pro order preparation workflow",
      caption: "Paperless station tickets with preparation timers and instant order bumping.",
    },
    quickSteps: [
      "Open `/kitchen` on any kitchen tablet, monitor, or screen.",
      "Select your kitchen station (e.g., Grill, Fryer, Salad & Cold, Bar, or All).",
      "Watch new orders arrive with an audible chime and clean ticket cards.",
      "Check item modifiers, special guest notes, and real-time elapsed prep timers.",
      "Start preparation for your station, then mark its tasks complete. Final Check & Order Release lets you release each dish as it finishes; the order is Ready with its last dish.",
    ],
    visualMockup: {
      type: "kds-ticket",
      caption: "Illustration of a kitchen order, its preparation status, and station actions.",
      altText: "Illustrative kitchen order showing its number, station, and status",
    },
    sections: [
      {
        id: "station-routing",
        title: "1. Station Routing & Kitchen Layout",
        content: [
          "In a busy restaurant, the grill chef does not need to see beverage orders, and the bartender does not need to see steaks. Kitchen Pro allows you to filter display screens by station:",
          "Hot Kitchen / Grill: Steaks, burgers, pizzas, hot entrees.",
          "Cold Station / Pantry: Fresh salads, raw bar, appetizers, desserts.",
          "Bar / Beverage: Cocktails, draft beer, wines, coffee, cold beverages.",
          "Final Check & Order Release: Shows the complete order across all stations so the kitchen pass coordinator can assemble final plates together.",
        ],
        callout: {
          type: "hospitality",
          title: "Protecting Kitchen Tablets",
          text: "Mount kitchen tablets at eye level using sturdy silicone wall mounts. This keeps screens free from heat, steam, and spills during dinner rushes.",
        },
      },
      {
        id: "timers-and-bumping",
        title: "2. Color-Coded Timers & Ticket Stages",
        content: [
          "Every ticket displays an active elapsed timer so your kitchen line knows exactly how long diners have been waiting:",
          "Green (< 10 minutes): Fresh ticket, normal prep window.",
          "Amber (10–20 minutes): Approaching target prep threshold.",
          "Red (> 20 minutes): Priority order needing immediate line attention.",
          "Each station marks its own work complete. As each dish finishes, an authorized person checks it (Final Check) and releases it, one dish at a time or together. The order becomes Ready when its last dish is released, and guests see “Part ready” until then.",
        ],
      },
    ],
    faqs: [
      {
        question: "Can staff at different kitchen stations work on an order at the same time?",
        answer:
          "Yes! Kitchen Pro synchronizes across all screens in real time. If the grill chef finishes their burger and bumps it, the Final Check screen updates immediately.",
      },
      {
        question: "Does Kitchen Pro work on affordable Android tablets?",
        answer:
          "Absolutely. Kitchen Pro runs in any web browser and is fully optimized for standard 10-inch Android tablets, iPads, and commercial touch monitors.",
      },
    ],
    dashboardLink: {
      label: "Open Kitchen Display",
      href: "/kitchen",
    },
    relatedArticleSlugs: ["live-orders-and-service", "table-floor-matrix", "reports-and-analytics"],
  },
  {
    id: "live-orders-and-service",
    slug: "live-orders-and-service",
    audience: "owner",
    category: "Front of House",
    title: "Service Counter, Guest Requests & Sold-Out Dishes",
    subtitle:
      "Review incoming orders, check requests from guests and keep dish availability current.",
    summary:
      "Use Service Counter to review and accept incoming orders. Use Dish Availability on your restaurant dashboard to mark an item sold out or restore it.",
    readTimeMinutes: 5,
    difficulty: "Beginner Friendly",
    lastUpdated: "2026-10-31",
    keywords: [
      "live orders",
      "order management",
      "service counter",
      "86 board",
      "sold out",
      "call waiter",
      "pickup",
    ],
    heroImage: {
      src: "/brand/orders/service-counter/hero-desktop-light.webp",
      alt: "Live service counter and front of house ordering",
      caption:
        "The Service Counter shows incoming orders. Dish Availability is a separate control on the restaurant dashboard.",
    },
    quickSteps: [
      "Open Service Counter to review new orders.",
      "Accept an incoming order once your restaurant can prepare it.",
      "Check guest service requests in your restaurant overview.",
      "Open Dish Availability from your dashboard and choose a dish to mark sold out.",
      "Mark tickets 'Served' (dine-in) or 'Collected' (pickup) upon delivery.",
    ],
    visualMockup: {
      type: "eight-six-board",
      caption: "An example of how you can mark a dish sold out or restore its availability.",
      altText: "Illustration of available and sold-out dishes",
    },
    sections: [
      {
        id: "order-acceptance",
        title: "1. Order Acceptance & Guest Assurance",
        content: [
          "In MenuMinute, order submission is not automatic acceptance. As a restaurant operator, you always maintain final authority over your kitchen's capacity.",
          "When a diner submits an order, it arrives with a chime in your pending queue. Once you click 'Accept', the guest's phone updates with confirmation and estimated prep time.",
        ],
      },
      {
        id: "eighty-six-board",
        title: "2. Marking a Dish Sold Out",
        content: [
          "Ran out of fresh salmon or the daily soup special? Don't make servers apologize at tables after diners order.",
          "On your restaurant dashboard, open Dish Availability and select the dish. Mark it sold out and wait for the confirmation before closing the panel. Guests opening or refreshing your live menu can then see the item is unavailable.",
        ],
        callout: {
          type: "hospitality",
          title: "Morning Reset",
          text: "Turn items back on just as easily the next morning when your fresh delivery arrives!",
        },
      },
      {
        id: "service-requests",
        title: "3. Service Requests & Waiter Calls",
        content: [
          "Guests scanning table QR codes can tap 'Call Waiter' or 'Request Bill' directly from their phones.",
          "These notifications pop up prominently in your Service Requests panel with the table number, allowing floor staff to respond swiftly and delight customers.",
        ],
      },
    ],
    faqs: [
      {
        question: "Can I reject an order if the kitchen is at full capacity?",
        answer:
          "Yes, you can reject an order with an optional polite note (such as 'Kitchen at maximum capacity; please try again in 15 minutes'). The guest is immediately notified on their phone.",
      },
      {
        question: "Does accepting an order collect payment?",
        answer:
          "Accepting an order confirms kitchen preparation. Payment can be recorded separately at the table via cash, card, or your POS terminal.",
      },
    ],
    dashboardLink: {
      label: "View Live Orders",
      href: "/dashboard/orders",
    },
    relatedArticleSlugs: ["kitchen-display-system", "table-floor-matrix", "pos-and-payments"],
  },
  {
    id: "table-floor-matrix",
    slug: "table-floor-matrix",
    audience: "owner",
    category: "Front of House",
    title: "Dining Floor: Tables, Chairs & Seating",
    subtitle:
      "Build your dining room with real tables and chairs, then tap to show who is seated right now.",
    summary:
      "The Dining Floor shows every table with its chairs. Add a table, name and number it, give it chairs, and your seating capacity is counted automatically. Hosts tap a chair or table to mark guests seated or free.",
    readTimeMinutes: 4,
    difficulty: "Beginner Friendly",
    lastUpdated: "2026-11-01",
    keywords: [
      "dining floor",
      "tables",
      "chairs",
      "sections",
      "seating",
      "occupancy",
      "host stand",
    ],
    heroImage: {
      src: "/brand/dashboard/editorial/dining-room-empty-light.svg",
      alt: "Dining floor with tables and chairs",
      caption: "Each table shows its chairs. Filled chairs are taken.",
    },
    quickSteps: [
      "Open 'Dining Floor' from the dashboard navigation.",
      "Choose 'Add table', give it a name and number, pick a section and shape, and set how many chairs it has.",
      "Use 'Add chair' to add more chairs, or to create spare chairs and assign them to a table later.",
      "When guests arrive, tap a chair to mark it taken, or choose 'Seat party' to fill the next free chairs.",
      "When they leave, tap the chair again or choose 'Clear table'.",
    ],
    visualMockup: {
      type: "service-bell",
      caption: "Table cards show their chairs, who is seated, open orders and the next booking.",
      altText: "Dining floor table cards with chairs",
    },
    sections: [
      {
        id: "tables-chairs",
        title: "1. Tables and chairs",
        content: [
          "Every table has a name, a number guests and staff see, and a permanent system ID that never changes if you rename or renumber it.",
          "Chairs are real records. A table's capacity is the number of chairs assigned to it, and Maximum occupancy is the total across all tables.",
          "Sections are the areas of your restaurant, like Main Dining, Patio or Rooftop. Put each table in a section to find it faster and to see how busy each area is.",
        ],
        callout: {
          type: "hospitality",
          title: "Host Stand Efficiency",
          text: "Keep the floor open at the host stand. One tap per party keeps the free-seat count honest, so you can quote waits with confidence.",
        },
      },
      {
        id: "seating",
        title: "2. Marking guests seated",
        content: [
          "Occupancy is set by your team, not guessed from orders. Open orders and bookings are shown as hints on the table card, but they never change a chair.",
          "If a table has been occupied for several hours with no open order, the card asks 'Still occupied?' so you can clear it in one tap.",
        ],
      },
    ],
    faqs: [
      {
        question: "Can I rename or renumber a table later?",
        answer:
          "Yes. Open the table's menu and choose Edit table. The system ID stays the same, so QR codes and past orders keep pointing at the right table.",
      },
      {
        question: "Why can't I archive a table?",
        answer:
          "A table with open orders, upcoming bookings, a live QR code or seated guests can't be archived. Resolve those first. Archived tables release their chairs so you can reuse them.",
      },
    ],
    dashboardLink: {
      label: "Open Dining Floor",
      href: "/dashboard/floor",
    },
    relatedArticleSlugs: ["qr-codes-and-tables", "live-orders-and-service", "pos-and-payments"],
  },
  {
    id: "pos-and-payments",
    slug: "pos-and-payments",
    audience: "owner",
    category: "Billing & POS",
    title: "Point of Sale (POS) & Payment Recording",
    subtitle:
      "Prepare counter orders, optionally mark a payment as received, and print a provisional customer invoice. Formal financial documents require separate approval.",
    summary:
      "Use Point of Sale to record orders and optionally note a payment received by staff. These records do not themselves capture card payments or prove bank settlement.",
    readTimeMinutes: 5,
    difficulty: "Comprehensive",
    lastUpdated: "2026-10-31",
    keywords: [
      "pos",
      "point of sale",
      "payments",
      "cash",
      "card",
      "receipts",
      "z-report",
      "register",
    ],
    heroImage: {
      src: "/brand/orders/service-counter/ticket-stack.webp",
      alt: "POS register and receipt printing",
      caption:
        "Record cash and card tenders accurately with thermal receipt printing and shift closing reports.",
    },
    quickSteps: [
      "Open 'POS' from the dashboard sidebar.",
      "View all attachable guest tickets and open table orders.",
      "Add published dishes to a new counter order, or open an eligible existing ticket. Choose a payment method only if staff actually received payment.",
      "Use 'Mark as Paid' when you have actually received payment. This is a staff record, not an automatic card charge or bank confirmation.",
      "Choose 'Print Invoice' and select the paper width (80 mm or 58 mm), then use your browser's print dialog.",
      "Open Reports & Insights to review the daily recorded totals; reconcile them against payments received.",
    ],
    visualMockup: {
      type: "cart-drawer",
      caption:
        "Clean POS summary showing itemized tickets, payment methods, and thermal receipt print actions.",
      altText: "POS register view with ticket details and payment recording buttons",
    },
    sections: [
      {
        id: "recording-payments",
        title: "1. Recording Payments Accurately",
        content: [
          "MenuMinute treats guest order values as draft orders until your staff records the actual payment received.",
          "When diners pay at their table or front counter, staff can select the exact tender type: Cash, Card, Digital Wallet, or Room Charge.",
          "This ensures your end-of-day accounting balances match your physical cash drawer and card batch totals.",
        ],
      },
      {
        id: "receipts-and-zreport",
        title: "2. Printing Invoices and Reviewing Daily Reports",
        content: [
          "MenuMinute provides print-friendly invoice layouts for 80 mm and 58 mm paper. Your browser, printer and drivers must support the chosen setup.",
          "Receipts cleanly list your restaurant name, table number, itemized dishes with modifiers, tax details, and warm thank-you message.",
          "The Daily Z-Report is available under Reports & Insights. It summarizes recorded activity and does not, by itself, certify taxes or verify a bank settlement.",
        ],
        callout: {
          type: "hospitality",
          title: "Printer Setup Simplicity",
          text: "Printer setup depends on your device, browser and printer. Install or configure the printer using its manufacturer's instructions before printing a sample.",
        },
      },
      {
        id: "upi-scan-and-pay",
        title: "3. Printing a UPI QR on unpaid bills",
        content: [
          "In Settings, open 'Get paid by UPI' and enter your UPI ID. Unpaid bills in Indian rupees then print a Scan & Pay block: a QR on one side and the amount with simple instructions on the other.",
          "The QR opens your customer's UPI app with your payee details, the bill amount and the bill number already filled in. MenuMinute only prints the link; it does not process or confirm the payment.",
          "Staff still record the payment in the till once they have actually received it. Paid, refunded and non-INR bills never print the QR.",
          "Test with a real phone and your own printer before relying on it, because UPI apps and printers differ.",
        ],
      },
    ],
    faqs: [
      {
        question: "Does MenuMinute take a commission on in-restaurant cash or card payments?",
        answer:
          "Never! MenuMinute charges zero percent (0%) commission on orders taken through your digital menu. You keep 100% of your hard-earned revenue.",
      },
    ],
    dashboardLink: {
      label: "Open POS Register",
      href: "/dashboard/pos",
    },
    relatedArticleSlugs: ["table-floor-matrix", "reports-and-analytics", "live-orders-and-service"],
  },
  {
    id: "reports-and-analytics",
    slug: "reports-and-analytics",
    audience: "owner",
    category: "Insights & Reports",
    title: "Reports, Analytics & Daily Shift Summaries",
    subtitle:
      "Understand your best-selling dishes, peak dining hours, order volumes, and export financial data.",
    summary:
      "Transform your dining data into smarter business decisions. See your top-selling items, compare lunch vs dinner order volumes, celebrate daily milestones, and export reports for your accountant.",
    readTimeMinutes: 5,
    difficulty: "Comprehensive",
    lastUpdated: "2026-10-31",
    keywords: [
      "reports",
      "analytics",
      "shift summary",
      "sales",
      "best sellers",
      "csv export",
      "milestones",
    ],
    heroImage: {
      src: "/brand/dashboard/editorial/hero-desktop-light.webp",
      alt: "Restaurant shift analytics and sales reports",
      caption:
        "Track shift milestones, top-selling dishes, and financial totals across any time period.",
    },
    quickSteps: [
      "Navigate to 'Reports' in your dashboard.",
      "Select your time range: Today, Yesterday, This Week, Last 7 Days, or This Month.",
      "Inspect the Shift Summary for order counts, completed tickets, and gross values.",
      "Review the Top-Selling Dishes leaderboard to see customer favorites.",
      "Click 'Export CSV' to download detailed records for spreadsheet analysis.",
    ],
    visualMockup: {
      type: "kds-ticket",
      caption: "Interactive performance cards highlight revenue trends and popular menu items.",
      altText: "Reports dashboard with sales charts and top-selling dishes",
    },
    sections: [
      {
        id: "daily-shift-summary",
        title: "1. The Daily Shift Summary Dialog",
        content: [
          "At the end of each shift, click 'Shift Summary' on your main dashboard to review the day's highlights.",
          "It summarizes total completed tickets, average order values, and highlights any milestones (e.g. '100th Order Celebrated Today!').",
          "It is the perfect tool for shift managers to debrief before handing over to the evening team.",
        ],
      },
      {
        id: "best-sellers",
        title: "2. Identifying Best-Sellers & Low-Performing Items",
        content: [
          "Use the dish leaderboard to discover which items are driving your sales and which rarely get ordered.",
          "High-volume dishes with good margins can be promoted to the 'Chef Recommendations' category in Menu Studio to boost revenue even further.",
        ],
        callout: {
          type: "hospitality",
          title: "Data-Driven Menu Engineering",
          text: "If a dish has high views but low orders, consider updating its photo or refining the description to make it more enticing.",
        },
      },
    ],
    faqs: [
      {
        question: "Can I export data for my accounting software (QuickBooks, Excel)?",
        answer:
          "Yes! Click the 'Export CSV' button to download an itemized spreadsheet compatible with Excel, Google Sheets, or your accounting software.",
      },
    ],
    dashboardLink: {
      label: "View Reports",
      href: "/dashboard/reports",
    },
    relatedArticleSlugs: ["pos-and-payments", "ember-assistant-and-settings"],
  },
  {
    id: "ember-assistant-and-settings",
    slug: "ember-assistant-and-settings",
    audience: "owner",
    category: "AI & Organization",
    title: "Ember AI Assistant, Team Roles & Security",
    subtitle:
      "Ask Ember questions about your restaurant operations, invite staff, and manage security settings.",
    summary:
      "Meet Ember, your in-dashboard restaurant assistant. Ask Ember everyday questions about today's orders, menu items, or kitchen status. Plus, learn how to invite staff members with safe, role-based access.",
    readTimeMinutes: 5,
    difficulty: "Beginner Friendly",
    lastUpdated: "2026-10-31",
    keywords: [
      "ember",
      "ai assistant",
      "team",
      "roles",
      "permissions",
      "security",
      "two factor",
      "invite",
    ],
    heroImage: {
      src: "/brand/organization/hospitality-house/illustrations/team-hall-light.webp",
      alt: "Ember AI Assistant and team security",
      caption: "Grounded conversational assistance and secure role-based team management.",
    },
    quickSteps: [
      "Click the Ember sparkle icon in your dashboard bottom bar or press Ctrl+K and ask a question.",
      "Ask things like: 'What dishes are sold out today?' or 'How many orders did we complete today?'.",
      "Invite your kitchen and floor staff under Settings > Team.",
      "Assign roles: Owner, Manager, Kitchen Staff, or Floor Staff.",
      "Enable Two-Factor Authentication (2FA) for extra account protection.",
    ],
    visualMockup: {
      type: "service-bell",
      caption: "Ember gives instant, grounded answers about your live restaurant data.",
      altText: "Ember AI chat dialog with operational questions and grounded answers",
    },
    sections: [
      {
        id: "chatting-with-ember",
        title: "1. Chatting with Ember: What You Can Ask",
        content: [
          "Ember speaks plain, human language and answers only using verified facts from your restaurant. You can ask:",
          "'What were our top-selling dishes this week?'",
          "'Are there any tickets waiting in the kitchen right now?'",
          "'Do we sell Truffle Fries on our published menu?'",
          "'How do I print table QR codes?'",
          "Ember will answer directly and provide convenient shortcuts straight to the right screen.",
        ],
        callout: {
          type: "delight",
          title: "Truthful & Grounded",
          text: "Ember is designed to use verified information where available, but may still make mistakes. Check important prices, payments and operating decisions in your dashboard.",
        },
      },
      {
        id: "team-roles",
        title: "2. Inviting Staff & Role Permissions",
        content: [
          "Keep your restaurant secure by giving staff members only the access they need:",
          "Owner: Full access to billing, settings, reports, menus, and staff invites.",
          "Manager: Access to menu editing, orders, kitchen display, floor matrix, and reports.",
          "Kitchen staff can use their assigned Kitchen Pro stations when permitted. Dish Availability uses separate access permissions.",
          "Service / Waiter: Access to Floor Matrix, Live Orders, and service calls.",
        ],
      },
    ],
    faqs: [
      {
        question: "Can staff members see our total subscription or billing information?",
        answer: "No. Billing and plan settings are strictly restricted to Organization Owners.",
      },
      {
        question: "Is Ember trained on other restaurants' data?",
        answer:
          "Restaurant information is restricted by your account and outlet permissions. See the Privacy Policy for how configured AI providers handle submitted information.",
      },
    ],
    dashboardLink: {
      label: "Open Organization Settings",
      href: "/dashboard/organization",
    },
    relatedArticleSlugs: ["getting-started", "menu-studio", "reports-and-analytics"],
  },
  {
    id: "tiffin-weekly-menu-and-bookings",
    slug: "tiffin-weekly-menu-and-bookings",
    audience: "owner",
    category: "Tiffin & Home Chefs",
    title: "Set Up Your Tiffin Weekly Menu and Take Bookings",
    subtitle: "Build combos, plan lunch and dinner for the week and share one booking link.",
    summary:
      "A tiffin outlet publishes a weekly menu on one public link. Customers choose a meal and book before your cutoff, with no app or account. This guide covers combos, the weekly plan, cutoffs and what happens when a meal fills up.",
    readTimeMinutes: 5,
    difficulty: "Beginner Friendly",
    lastUpdated: "2026-12-04",
    keywords: [
      "tiffin",
      "home chef",
      "weekly menu",
      "combo",
      "booking",
      "cutoff",
      "lunch",
      "dinner",
    ],
    heroImage: {
      src: "/docs-media/tiffin-week-desktop-light.webp",
      alt: "MenuMinute Tiffin weekly menu planner with lunch and dinner combos",
      caption: "Plan the week once and share a single link.",
    },
    quickSteps: [
      "Open Tiffin in your dashboard and add your combos with prices and add-ons.",
      "Open the weekly menu and choose combos for lunch and dinner on each day.",
      "Set the cutoff for each meal and, if you like, a cap on meals.",
      "Copy your public weekly menu link and share it with customers.",
      "Watch bookings arrive as orders and open the cooking list before you cook.",
    ],
    sections: [
      {
        id: "section-1",
        title: "1. Create your combos",
        content: [
          "A combo is one thing a customer can book, such as a thali, a box or a set of dishes. Give it a name, a price and the items it includes. Add optional add-ons, such as an extra roti, with their own price.",
          "Prices are checked by the server when a customer books. A price that changes while someone is booking asks them to confirm again.",
        ],
      },
      {
        id: "section-2",
        title: "2. Plan the week",
        content: [
          "Assign combos to lunch and dinner for each weekday. Close a meal for a holiday, or change a single date without touching the rest of the week.",
          "Customers see only meals that are open, and meals are shown with their pickup window.",
        ],
      },
      {
        id: "section-3",
        title: "3. Cutoffs and meal caps",
        content: [
          "Each meal has a cutoff. After it, the meal shows as closed and cannot be booked.",
          "You can also set a cap on meals. When it is reached the meal shows as sold out. Customers never see your remaining count.",
        ],
      },
      {
        id: "section-4",
        title: "4. Share the link",
        content: [
          "Your weekly menu has one public link. Share it on WhatsApp, Instagram or a signboard. Customers book without installing anything.",
          "Payment is arranged between you and your customer after booking. MenuMinute does not take online payment for tiffin bookings.",
        ],
      },
    ],
    faqs: [
      {
        question: "Do bookings need the Ordering plan?",
        answer:
          "Yes. You can set up combos and your weekly menu for free, but taking bookings needs the Ordering plan on your outlet.",
      },
      {
        question: "Can I try this before signing up?",
        answer:
          "Yes. Open the Tiffin door on the live demo to explore a sample kitchen. The demo uses made-up data and resets every 30 minutes.",
      },
    ],
    dashboardLink: {
      label: "Open Tiffin",
      href: "/dashboard/tiffin",
    },
    relatedArticleSlugs: ["tiffin-cooking-list-and-delivery", "getting-started"],
  },
  {
    id: "tiffin-cooking-list-and-delivery",
    slug: "tiffin-cooking-list-and-delivery",
    audience: "owner",
    category: "Tiffin & Home Chefs",
    title: "Use the Tiffin Cooking List and Delivery Route",
    subtitle: "One page per meal: what to cook, what to pack and where to deliver.",
    summary:
      "Job cards turn your bookings into a cooking list. Pick a date and meal, then switch between Prep, Packing and Route. Print a view or share a read-only link with a helper or driver.",
    readTimeMinutes: 4,
    difficulty: "Beginner Friendly",
    lastUpdated: "2026-12-04",
    keywords: [
      "tiffin",
      "job card",
      "cooking list",
      "packing",
      "delivery route",
      "delivery areas",
      "print",
      "share link",
    ],
    heroImage: {
      src: "/docs-media/tiffin-job-card-desktop-light.webp",
      alt: "MenuMinute Tiffin job card with prep totals and packing list",
      caption: "Prep, packing and route for one meal.",
    },
    quickSteps: [
      "Open Tiffin, then Job cards.",
      "Choose the date and lunch or dinner.",
      "Check Prep for totals, Packing for each box and Route for deliveries.",
      "Print the view or create a share link for a helper or driver.",
      "Add or rename delivery areas under Areas.",
    ],
    sections: [
      {
        id: "section-1",
        title: "1. Prep, Packing and Route",
        content: [
          "Prep shows the totals to cook. Packing lists what goes in each customer's box. Route lists delivery stops with address and phone, grouped by your delivery areas.",
          "Rejected, cancelled and expired bookings are left out. Pending bookings are counted and flagged so you can decide before you cook.",
        ],
      },
      {
        id: "section-2",
        title: "2. If you change a combo after people book",
        content: [
          "The page warns you when a combo was edited after a booking, because the prep totals use the combo as it is now. Each packing line still shows what the customer booked.",
        ],
      },
      {
        id: "section-3",
        title: "3. Print or share",
        content: [
          "Use Print for a paper copy that hides the workspace around it. Or create a share link: a read-only link to one view that you can revoke at any time and that expires six hours after the meal ends.",
          "Prep links show totals only. Packing links show first names and combo lines. Route links show stops with address and phone, so share those only with people you trust.",
        ],
      },
      {
        id: "section-4",
        title: "4. Delivery areas",
        content: [
          "Add the neighbourhoods you deliver to under Areas. Delivery is offered to customers only while at least one area exists. Removing an area keeps old bookings' addresses and shows them under No area.",
        ],
      },
    ],
    faqs: [
      {
        question: "How long are delivery addresses kept?",
        answer:
          "Delivery addresses, notes and phone numbers are cleared from bookings 90 days after the meal date. Totals and order history are kept.",
      },
      {
        question: "Does MenuMinute track my riders?",
        answer:
          "No. The route is a list for your driver. MenuMinute does not provide live rider tracking or courier dispatch.",
      },
    ],
    dashboardLink: {
      label: "Open job cards",
      href: "/dashboard/tiffin/job-cards",
    },
    relatedArticleSlugs: ["tiffin-weekly-menu-and-bookings", "live-orders-and-service"],
  },
];
