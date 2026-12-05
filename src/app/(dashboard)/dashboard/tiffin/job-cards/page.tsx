import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { ForbiddenError, NotFoundError, RateLimitError, ValidationError } from "@/lib/errors";
import { getDefaultOrActiveRestaurant } from "@/modules/restaurants/service";
import { tiffinNavEnabled } from "@/modules/tiffin/dashboard-access";
import { readJobCard, type JobCard } from "@/modules/tiffin/job-cards";
import { readTiffinMenu } from "@/modules/tiffin/service";
import { listShareLinks } from "@/modules/tiffin/share-links";
import { JOB_CARD_VIEWS, JobCardView } from "./job-card";
import { PrintButton } from "./print-button";
import { ShareLinks } from "./share-links";
import "../tiffin.css";
import "./print.css";

export const metadata: Metadata = {
  title: "Job cards | MenuMinute",
  robots: { index: false, follow: false },
};

type Search = { date?: string; slot?: string; view?: string };
const VIEW_LABEL = { prep: "Prep", packing: "Packing", route: "Delivery route" } as const;

export default async function JobCardsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const session = await auth();
  if (!session?.user.id) redirect("/login");
  const outlet = await getDefaultOrActiveRestaurant(session.user.id, session.activeOutletId);
  if (!outlet) redirect("/onboarding");
  if (!tiffinNavEnabled(outlet.outletType)) notFound();
  const actor = { userId: session.user.id, sessionId: session.session.id };
  const query = await searchParams;
  const slot = query.slot === "dinner" ? "dinner" : "lunch";
  const view = JOB_CARD_VIEWS.find((v) => v === query.view) ?? "prep";

  let menu: Awaited<ReturnType<typeof readTiffinMenu>>;
  try {
    menu = await readTiffinMenu(actor, outlet.id);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    if (error instanceof ForbiddenError)
      return <Message text="You do not have permission to view job cards." />;
    throw error;
  }
  const date = query.date ?? menu.outlet.today;

  let card: JobCard | null = null;
  let problem: string | null = null;
  try {
    card = await readJobCard(actor, outlet.id, { date, slot });
  } catch (error) {
    if (error instanceof ForbiddenError)
      return <Message text="You do not have permission to view job cards." />;
    if (error instanceof ValidationError) problem = "Choose a valid date.";
    else if (error instanceof RateLimitError)
      problem = "Too many job card requests. Wait a minute and try again.";
    else if (error instanceof NotFoundError) notFound();
    else throw error;
  }

  // Share links need the Ordering entitlement; a failed list just hides existing links.
  const links =
    card && !card.routeLocked ? await listShareLinks(actor, outlet.id).catch(() => []) : [];
  const href = (next: Partial<Search>) => {
    const params = new URLSearchParams({ date, slot, view, ...next });
    return `/dashboard/tiffin/job-cards?${params.toString()}`;
  };
  return (
    <main className="tiffin-shell">
      <nav aria-label="Breadcrumb" className="tiffin-crumbs tiffin-noprint">
        <Link href="/dashboard/tiffin">Tiffin menu</Link>
        <Link href="/dashboard/tiffin/areas">Delivery areas</Link>
      </nav>
      <h1 className="tiffin-noprint">Job cards</h1>
      <form
        method="get"
        className="tiffin-toolbar tiffin-noprint"
        aria-label="Choose a day and meal"
      >
        <label className="tiffin-label" htmlFor="jc-date">
          Date
        </label>
        <input
          id="jc-date"
          name="date"
          type="date"
          className="tiffin-field"
          defaultValue={date}
          required
        />
        <label className="tiffin-label" htmlFor="jc-slot">
          Meal
        </label>
        <select id="jc-slot" name="slot" className="tiffin-field" defaultValue={slot}>
          <option value="lunch">Lunch</option>
          <option value="dinner">Dinner</option>
        </select>
        <input type="hidden" name="view" value={view} />
        <button type="submit" className="tiffin-btn tiffin-primary">
          Show
        </button>
      </form>
      <nav aria-label="Job card views" className="tiffin-toolbar tiffin-noprint">
        {JOB_CARD_VIEWS.map((v) => (
          <Link
            key={v}
            href={href({ view: v })}
            className="tiffin-btn"
            aria-current={v === view ? "page" : undefined}
          >
            {VIEW_LABEL[v]}
          </Link>
        ))}
      </nav>
      {problem ? (
        <p role="alert" className="tiffin-form-error">
          {problem}
        </p>
      ) : card ? (
        <>
          {card.routeLocked ? (
            <p className="tiffin-hint tiffin-noprint">
              Printing, the route list and share links are part of the Ordering plan.
            </p>
          ) : (
            <PrintButton />
          )}
          <JobCardView
            card={card}
            view={view}
            currency={menu.outlet.currency}
            title={`${VIEW_LABEL[view]} · ${slot === "lunch" ? "Lunch" : "Dinner"} · ${date}`}
          />
          {!card.routeLocked ? (
            <ShareLinks
              key={`${date}-${slot}-${view}`}
              outletId={outlet.id}
              date={date}
              slot={slot}
              view={view}
              initialLinks={links}
            />
          ) : null}
        </>
      ) : null}
    </main>
  );
}

function Message({ text }: { text: string }) {
  return (
    <main className="tiffin-shell">
      <h1>Job cards</h1>
      <p className="tiffin-muted" role="alert">
        {text}
      </p>
    </main>
  );
}
