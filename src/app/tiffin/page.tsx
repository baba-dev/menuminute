import Image from "next/image";
import Link from "next/link";
import { ArrowRight, Check, ChevronRight, Minus, Sparkles } from "lucide-react";
import { MarketingPageShell } from "@/components/marketing/pages/marketing-page-shell";
import { tiffinPage as c } from "@/content/marketing/tiffin";
import { PUBLIC_ORIGIN, faqJsonLd, marketingMetadata, safeJsonLd } from "@/lib/marketing/seo";

export const metadata = marketingMetadata({
  title: c.seoTitle,
  description: c.seoDescription,
  pathname: "/tiffin",
});

const primaryButton =
  "inline-flex min-h-12 items-center gap-2 rounded-xl bg-orange-600 px-6 py-3 text-sm font-bold text-white transition hover:bg-orange-700";
const secondaryButton =
  "border-border bg-card hover:bg-muted inline-flex min-h-12 items-center gap-2 rounded-xl border px-6 py-3 text-sm font-bold";
const eyebrow = "text-xs font-bold tracking-widest text-orange-700 uppercase dark:text-orange-300";
const h2 = "font-display mt-4 text-3xl font-extrabold tracking-tight sm:text-4xl";

function CookingList() {
  const list = c.cookingList;
  const rows = (title: string, items: ReadonlyArray<{ name: string; quantity: number }>) => (
    <div>
      <h3 className="text-muted-foreground text-xs font-bold tracking-widest uppercase">{title}</h3>
      <ul className="mt-2 divide-y divide-stone-200/70 dark:divide-stone-700/70">
        {items.map((item) => (
          <li key={item.name} className="flex items-center justify-between py-2 text-sm">
            <span>{item.name}</span>
            <span className="font-display text-lg font-bold tabular-nums">{item.quantity}</span>
          </li>
        ))}
      </ul>
    </div>
  );
  return (
    <figure className="border-border bg-card rounded-[2rem] border p-6 shadow-2xl shadow-stone-950/10 sm:p-8">
      <figcaption className="text-muted-foreground mb-5 text-xs">{list.caption}</figcaption>
      <p className="font-display text-xl font-bold">{list.title}</p>
      <div className="mt-5 grid gap-6 sm:grid-cols-2">
        {rows("Combos to prepare", list.combos)}
        {rows("Dish totals", list.dishes)}
        {rows("Add-ons", list.addons)}
      </div>
    </figure>
  );
}

export default function TiffinPage() {
  const breadcrumbs = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: PUBLIC_ORIGIN + "/" },
      { "@type": "ListItem", position: 2, name: "Tiffin", item: PUBLIC_ORIGIN + "/tiffin" },
    ],
  };
  return (
    <MarketingPageShell>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(breadcrumbs) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(faqJsonLd(c.faqs)) }}
      />

      <section className="border-border via-background relative overflow-hidden border-b bg-gradient-to-br from-orange-500/10 to-amber-500/10">
        <div className="mx-auto max-w-7xl px-5 pt-8 pb-16 sm:px-6 sm:pb-24 lg:px-8">
          <nav
            aria-label="Breadcrumb"
            className="text-muted-foreground mb-12 flex flex-wrap items-center gap-2 text-sm"
          >
            <Link href="/" className="hover:text-foreground">
              Home
            </Link>
            <ChevronRight size={14} aria-hidden="true" />
            <span className="text-foreground font-semibold" aria-current="page">
              Tiffin
            </span>
          </nav>
          <div className="grid items-center gap-10 lg:grid-cols-2 lg:gap-16">
            <div className="min-w-0">
              <span className="inline-flex items-center gap-2 rounded-full border border-orange-500/25 bg-orange-500/10 px-4 py-2 text-xs font-bold tracking-widest text-orange-800 uppercase dark:text-orange-200">
                <Sparkles size={15} aria-hidden="true" /> {c.eyebrow}
              </span>
              <h1 className="font-display mt-6 max-w-xl text-4xl leading-[1.1] font-extrabold tracking-tight sm:text-5xl xl:text-6xl">
                {c.headline}
              </h1>
              <p className="text-muted-foreground mt-6 max-w-xl text-lg leading-8">{c.intro}</p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Link href="/register" className={primaryButton}>
                  Start free <ArrowRight size={17} aria-hidden="true" />
                </Link>
                <a href="#day" className={secondaryButton}>
                  See how a day works
                </a>
              </div>
              <p className="text-muted-foreground mt-5 flex gap-2 text-sm leading-6">
                <Check className="mt-1 size-4 shrink-0 text-orange-600" aria-hidden="true" />
                {c.heroNote}
              </p>
            </div>
            <CookingList />
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-5 py-16 sm:px-6 sm:py-24 lg:px-8">
        <div className="grid gap-9 lg:grid-cols-[1fr_2fr]">
          <div>
            <p className={eyebrow}>The daily scramble</p>
            <h2 className={h2}>{c.problems.title}</h2>
            <p className="text-muted-foreground mt-5 leading-8">{c.problems.closing}</p>
          </div>
          <ul className="grid gap-4 sm:grid-cols-2">
            {c.problems.items.map((item) => (
              <li
                key={item}
                className="border-border bg-card rounded-2xl border p-6 text-base leading-7"
              >
                {item}
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="border-border bg-muted/40 border-y">
        <div className="mx-auto max-w-7xl px-5 py-16 sm:px-6 sm:py-24 lg:px-8">
          <p className={eyebrow}>How it works</p>
          <h2 className={h2}>{c.steps.title}</h2>
          <ol className="mt-10 grid gap-5 md:grid-cols-3">
            {c.steps.items.map((step, index) => (
              <li key={step.title} className="border-border bg-card rounded-3xl border p-7">
                <span className="font-display text-4xl font-extrabold text-orange-600">
                  {index + 1}
                </span>
                <h3 className="font-display mt-4 text-xl font-bold">{step.title}</h3>
                <p className="text-muted-foreground mt-3 leading-7">{step.detail}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-5 py-16 sm:px-6 sm:py-24 lg:px-8">
        <p className={eyebrow}>What you get</p>
        <h2 className={h2}>{c.features.title}</h2>
        <ul className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {c.features.items.map((feature) => (
            <li key={feature.title} className="border-border bg-card rounded-3xl border p-7">
              <h3 className="font-display text-xl font-bold">{feature.title}</h3>
              <p className="text-muted-foreground mt-3 leading-7">{feature.detail}</p>
            </li>
          ))}
        </ul>
      </section>

      <section
        id="screens"
        className="mx-auto max-w-7xl scroll-mt-24 px-5 py-16 sm:px-6 sm:py-24 lg:px-8"
      >
        <p className={eyebrow}>In the product</p>
        <h2 className={h2}>{c.screens.title}</h2>
        <p className="text-muted-foreground mt-3 text-sm">{c.screens.note}</p>
        <ul className="mt-10 grid gap-6 md:grid-cols-3">
          {c.screens.items.map((shot) => (
            <li key={shot.id} className="border-border bg-card overflow-hidden rounded-3xl border">
              <Image
                src={`/docs-media/${shot.id}-desktop-light.webp`}
                width={1200}
                height={750}
                sizes="(max-width: 768px) 100vw, 33vw"
                alt={shot.alt}
                className="h-auto w-full dark:hidden"
              />
              <Image
                src={`/docs-media/${shot.id}-desktop-dark.webp`}
                width={1200}
                height={750}
                sizes="(max-width: 768px) 100vw, 33vw"
                alt=""
                aria-hidden="true"
                className="hidden h-auto w-full dark:block"
              />
              <div className="p-5">
                <h3 className="font-display text-lg font-bold">{shot.title}</h3>
                <p className="text-muted-foreground mt-1 text-sm leading-6">{shot.detail}</p>
              </div>
            </li>
          ))}
        </ul>
        <div className="mt-8">
          <Link href="/demo" className={secondaryButton}>
            {c.screens.demoLabel} <ArrowRight size={17} aria-hidden="true" />
          </Link>
        </div>
      </section>

      <section id="day" className="border-border bg-muted/40 scroll-mt-24 border-y">
        <div className="mx-auto max-w-7xl px-5 py-16 sm:px-6 sm:py-24 lg:px-8">
          <p className={eyebrow}>The working day</p>
          <h2 className={h2}>{c.day.title}</h2>
          <p className="text-muted-foreground mt-3 text-sm">{c.day.note}</p>
          <ol className="mt-10 grid gap-5 md:grid-cols-4">
            {c.day.stages.map((stage) => (
              <li key={stage.time} className="border-border bg-card rounded-3xl border p-6">
                <p className="text-sm font-bold text-orange-700 dark:text-orange-300">
                  {stage.time}
                </p>
                <p className="mt-3 leading-7">{stage.detail}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section id="pricing" className="mx-auto max-w-4xl scroll-mt-24 px-5 py-16 sm:px-6 sm:py-24">
        <p className={eyebrow}>Pricing</p>
        <h2 className={h2}>{c.pricing.title}</h2>
        <div className="border-border bg-card relative mt-10 overflow-x-auto rounded-3xl border">
          <table className="w-full min-w-[32rem] text-left text-sm">
            <caption className="sr-only">Tiffin features on the Free and Ordering plans</caption>
            <thead>
              <tr className="border-border border-b">
                <th scope="col" className="p-5 font-semibold">
                  Feature
                </th>
                <th scope="col" className="p-5 font-semibold">
                  Free
                  <span className="font-display block text-xl font-extrabold">
                    {c.pricing.freePrice}
                  </span>
                </th>
                <th scope="col" className="p-5 font-semibold">
                  Ordering
                  <span className="font-display block text-xl font-extrabold">
                    {c.pricing.paidPrice}
                  </span>
                  <span className="text-muted-foreground block text-xs font-normal">
                    or {c.pricing.paidPriceAlt}
                  </span>
                </th>
              </tr>
            </thead>
            <tbody>
              {c.pricing.rows.map((row) => (
                <tr key={row.label} className="border-border border-b last:border-b-0">
                  <th scope="row" className="p-5 font-medium">
                    {row.label}
                  </th>
                  {[row.free, row.paid].map((included, index) => (
                    <td key={index} className="p-5">
                      {included ? (
                        <>
                          <Check className="size-5 text-emerald-600" aria-hidden="true" />
                          <span className="sr-only">Included</span>
                        </>
                      ) : (
                        <>
                          <Minus className="text-muted-foreground size-5" aria-hidden="true" />
                          <span className="sr-only">Not included</span>
                        </>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-muted-foreground mt-4 text-sm leading-6">{c.pricing.footnote}</p>
        <div className="mt-6">
          <Link href="/register" className={primaryButton}>
            Start free <ArrowRight size={17} aria-hidden="true" />
          </Link>
        </div>
      </section>

      <section className="border-border bg-muted/40 border-y">
        <div className="mx-auto max-w-7xl px-5 py-16 sm:px-6 sm:py-20 lg:px-8">
          <h2 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">
            {c.trust.title}
          </h2>
          <ul className="mt-8 grid gap-4 md:grid-cols-3">
            {c.trust.items.map((item) => (
              <li
                key={item}
                className="border-border bg-card flex gap-3 rounded-2xl border p-6 leading-7"
              >
                <Check className="mt-1 size-5 shrink-0 text-orange-600" aria-hidden="true" />
                {item}
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground mt-6 text-sm">
            Read our{" "}
            <Link href="/privacy" className="underline underline-offset-2">
              privacy policy
            </Link>
            .
          </p>
        </div>
      </section>

      <section className="mx-auto max-w-4xl px-5 py-16 sm:px-6 sm:py-24">
        <h2 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">
          Questions, answered plainly
        </h2>
        <div className="mt-8 grid gap-3">
          {c.faqs.map((faq) => (
            <details key={faq.question} className="border-border bg-card group rounded-2xl border">
              <summary className="cursor-pointer list-none p-5 font-semibold">
                {faq.question}
              </summary>
              <p className="text-muted-foreground px-5 pb-5 leading-7">{faq.answer}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="border-border border-t bg-gradient-to-br from-orange-500/10 to-amber-500/10">
        <div className="mx-auto max-w-3xl px-5 py-16 text-center sm:py-24">
          <h2 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">
            {c.finalCta.title}
          </h2>
          <p className="text-muted-foreground mt-4">{c.finalCta.note}</p>
          <div className="mt-8 flex justify-center">
            <Link href="/register" className={primaryButton}>
              Start free <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </section>
    </MarketingPageShell>
  );
}
