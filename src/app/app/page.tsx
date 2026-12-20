import Link from "next/link";
import { Apple, Download, Monitor, Smartphone, WifiOff } from "lucide-react";
import { MarketingPageShell } from "@/components/marketing/pages/marketing-page-shell";
import { InstalledAppRedirect } from "@/components/app-promo/installed-app-redirect";
import { faqJsonLd, marketingMetadata, safeJsonLd } from "@/lib/marketing/seo";
import { PLAY_STORE_URL } from "@/lib/pwa/play-store";

export const metadata = marketingMetadata({
  title: "Get the MenuMinute App — Android, iPhone & Desktop",
  description:
    "Run your restaurant from your phone. Install the MenuMinute Android app from Google Play, or add the web app to your iPhone, iPad or desktop in seconds.",
  pathname: "/app",
});

const FAQ = [
  {
    question: "Do my guests need the app?",
    answer:
      "No. Guests scan your QR code and browse or order in their browser, with nothing to install or sign up for. The app is for you and your team.",
  },
  {
    question: "Which should I choose: the Android app or the web app?",
    answer:
      "On Android, use the Google Play app. On iPhone, iPad, Mac and Windows, install the web app (PWA) from your browser. Both open the same MenuMinute workspace and the same data.",
  },
  {
    question: "Does it work offline?",
    answer:
      "Live actions such as ordering, the kitchen board and menu edits need a connection. When you are offline the app says so instead of queueing changes that could be lost or duplicated.",
  },
  {
    question: "Will I need to sign in again?",
    answer:
      "You sign in once per device. The Android app and your browser keep separate sessions, so the first launch after switching asks you to sign in.",
  },
  {
    question: "Can I print receipts from the app?",
    answer:
      "The Android app supports Bluetooth and USB receipt printers. Browsers on other devices use the system print dialog.",
  },
  {
    question: "How do I remove it?",
    answer:
      "Android: uninstall from Google Play or long-press the icon. iPhone: long-press the icon and choose Remove App. Desktop: open the installed app's menu and choose Uninstall.",
  },
];

const HIGHLIGHTS = [
  ["Run service live", "See new orders arrive and move them through the kitchen with a tap."],
  ["Edit the menu anywhere", "Change prices, mark dishes sold out or import a menu from a photo."],
  ["One workspace, every device", "The same outlets, menus and team on your phone and your desk."],
];

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="bg-primary text-primary-foreground mt-0.5 grid size-7 flex-none place-items-center rounded-full text-sm font-bold">
        {n}
      </span>
      <span className="leading-7">{children}</span>
    </li>
  );
}

function Card({
  id,
  icon,
  title,
  badge,
  children,
}: {
  id: string;
  icon: React.ReactNode;
  title: string;
  badge: string;
  children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="border-border bg-card scroll-mt-24 rounded-3xl border p-7 shadow-sm"
    >
      <div className="flex items-center gap-3">
        <span className="bg-primary/10 text-primary grid size-11 place-items-center rounded-2xl">
          {icon}
        </span>
        <div>
          <p className="text-primary text-xs font-extrabold tracking-widest uppercase">{badge}</p>
          <h2 id={`${id}-title`} className="font-display text-xl font-bold">
            {title}
          </h2>
        </div>
      </div>
      <div className="mt-5">{children}</div>
    </section>
  );
}

export default function AppGuidePage() {
  return (
    <MarketingPageShell>
      <InstalledAppRedirect />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(faqJsonLd(FAQ)) }}
      />
      <section className="border-border via-background border-b bg-gradient-to-br from-orange-500/15 to-amber-500/10 px-5 py-16 sm:py-24">
        <div className="mx-auto max-w-5xl">
          <p className="text-primary text-sm font-extrabold tracking-widest uppercase">
            MenuMinute on your devices
          </p>
          <h1 className="font-display mt-3 max-w-3xl text-4xl leading-[1.05] font-bold tracking-tight sm:text-6xl">
            Your whole restaurant, in your pocket.
          </h1>
          <p className="text-muted-foreground mt-6 max-w-2xl text-lg leading-8">
            Service doesn&apos;t wait for a laptop. Take orders, run the kitchen and fix the menu
            from the phone you already carry. Guests still just scan and order, with no app needed.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <a
              href={PLAY_STORE_URL}
              className="bg-primary text-primary-foreground inline-flex min-h-12 items-center gap-2 rounded-xl px-6 py-3 font-semibold shadow-lg"
            >
              <Smartphone className="size-5" aria-hidden="true" /> Get it on Google Play
            </a>
            <a
              href="#web-app"
              className="border-border bg-card hover:bg-muted inline-flex min-h-12 items-center gap-2 rounded-xl border px-6 py-3 font-semibold"
            >
              <Download className="size-5" aria-hidden="true" /> iPhone &amp; desktop
            </a>
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-5xl px-5 py-14">
        <ul className="grid gap-4 sm:grid-cols-3">
          {HIGHLIGHTS.map(([title, detail]) => (
            <li key={title} className="border-border bg-card rounded-2xl border p-5">
              <h2 className="font-semibold">{title}</h2>
              <p className="text-muted-foreground mt-1.5 text-sm leading-6">{detail}</p>
            </li>
          ))}
        </ul>

        <div className="mt-10 grid gap-6 lg:grid-cols-2">
          <Card
            id="android"
            icon={<Smartphone className="size-5" aria-hidden="true" />}
            badge="Android"
            title="Install from Google Play"
          >
            <ol className="space-y-3">
              <Step n={1}>
                Open the{" "}
                <a className="text-primary font-semibold underline" href={PLAY_STORE_URL}>
                  MenuMinute listing on Google Play
                </a>{" "}
                on your phone or tablet and tap <strong>Install</strong>.
              </Step>
              <Step n={2}>
                Open <strong>MenuMinute</strong> and sign in with email, or Google in your browser.
              </Step>
              <Step n={3}>
                Pick your outlet. Orders, the kitchen board and Menu Studio are one tap away.
              </Step>
            </ol>
            <p className="text-muted-foreground mt-5 text-sm leading-6">
              Needs Android 8.0 or newer. If you opened MenuMinute in Chrome on Android, the
              &ldquo;Install&rdquo; prompt takes you to Google Play instead of adding a web
              shortcut. Bluetooth and USB receipt printers are supported in the app.
            </p>
          </Card>

          <Card
            id="web-app"
            icon={<Apple className="size-5" aria-hidden="true" />}
            badge="iPhone, iPad & Mac"
            title="Add the web app (PWA)"
          >
            <ol className="space-y-3">
              <Step n={1}>
                Open <strong>food.bababuilds.com</strong> in <strong>Safari</strong>.
              </Step>
              <Step n={2}>
                Tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>.
              </Step>
              <Step n={3}>
                Tap <strong>Add</strong>. Open MenuMinute from your Home Screen and sign in.
              </Step>
            </ol>
            <p className="text-muted-foreground mt-5 text-sm leading-6">
              On a Mac, Safari&apos;s <strong>File → Add to Dock</strong> does the same. Use Safari
              on iPhone and iPad: other iOS browsers can&apos;t add apps to the Home Screen the same
              way.
            </p>
          </Card>

          <Card
            id="desktop"
            icon={<Monitor className="size-5" aria-hidden="true" />}
            badge="Windows, Mac & Linux"
            title="Install on your computer"
          >
            <ol className="space-y-3">
              <Step n={1}>
                Open <strong>food.bababuilds.com</strong> in Chrome or Edge.
              </Step>
              <Step n={2}>
                Click the <strong>Install</strong> icon at the right of the address bar, or choose
                it from the browser menu (<em>Cast, save and share → Install page as app</em> in
                Chrome).
              </Step>
              <Step n={3}>
                Confirm. MenuMinute opens in its own window and appears in your Start menu, Dock or
                app launcher.
              </Step>
            </ol>
          </Card>

          <Card
            id="offline"
            icon={<WifiOff className="size-5" aria-hidden="true" />}
            badge="Good to know"
            title="How it behaves"
          >
            <ul className="text-muted-foreground list-disc space-y-2 pl-5 leading-7">
              <li>Ordering, the kitchen board, payments and menu edits need a connection.</li>
              <li>Offline, the app tells you plainly. It never queues an order to replay later.</li>
              <li>Updates arrive automatically; the web app asks before reloading.</li>
              <li>Signing out removes access on that device. Your data stays in your account.</li>
            </ul>
          </Card>
        </div>

        <section aria-labelledby="faq-title" className="mt-14">
          <h2 id="faq-title" className="font-display text-2xl font-bold">
            Questions, answered
          </h2>
          <div className="mt-5 grid gap-3">
            {FAQ.map(({ question, answer }) => (
              <details key={question} className="border-border bg-card group rounded-2xl border">
                <summary className="min-h-12 cursor-pointer list-none px-5 py-4 font-semibold">
                  {question}
                </summary>
                <p className="text-muted-foreground px-5 pb-5 leading-7">{answer}</p>
              </details>
            ))}
          </div>
        </section>

        <div className="border-border bg-card mt-12 flex flex-wrap items-center justify-between gap-4 rounded-3xl border p-7">
          <div>
            <h2 className="font-display text-xl font-bold">Not set up yet?</h2>
            <p className="text-muted-foreground mt-1">
              Create your free QR menu first, then take it with you.
            </p>
          </div>
          <Link
            href="/register"
            className="bg-primary text-primary-foreground inline-flex min-h-12 items-center rounded-xl px-6 py-3 font-semibold"
          >
            Start for free
          </Link>
        </div>
      </div>
    </MarketingPageShell>
  );
}
