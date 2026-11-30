import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import { getDefaultOrActiveRestaurant } from "@/modules/restaurants/service";
import { listCustomers } from "@/modules/tiffin/customers";
import { tiffinNavEnabled } from "@/modules/tiffin/dashboard-access";
import { readTiffinMenu } from "@/modules/tiffin/service";
import { listSubscriptions } from "@/modules/tiffin/subscriptions";
import { SubscriptionsManager } from "./subscriptions-manager";
import "../tiffin.css";

export const metadata: Metadata = {
  title: "Subscriptions | MenuMinute",
  robots: { index: false, follow: false },
};

export default async function TiffinSubscriptionsPage() {
  const session = await auth();
  if (!session?.user.id) redirect("/login");
  const outlet = await getDefaultOrActiveRestaurant(session.user.id, session.activeOutletId);
  if (!outlet) redirect("/onboarding");
  if (!tiffinNavEnabled(outlet.outletType)) notFound();
  const actor = { userId: session.user.id, sessionId: session.session.id };
  let data: {
    customers: Awaited<ReturnType<typeof listCustomers>>;
    subs: Awaited<ReturnType<typeof listSubscriptions>>;
    menu: Awaited<ReturnType<typeof readTiffinMenu>>;
  };
  try {
    const [customers, subs, menu] = await Promise.all([
      listCustomers(actor, outlet.id),
      listSubscriptions(actor, outlet.id),
      readTiffinMenu(actor, outlet.id),
    ]);
    data = { customers, subs, menu };
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    if (error instanceof ForbiddenError)
      return (
        <main className="tiffin-shell">
          <h1>Subscriptions</h1>
          <p className="tiffin-muted" role="alert">
            You do not have permission to view subscriptions.
          </p>
        </main>
      );
    throw error;
  }
  return (
    <main className="tiffin-shell">
      <nav aria-label="Breadcrumb" className="tiffin-crumbs">
        <Link href="/dashboard/tiffin">Tiffin menu</Link>
        <Link href="/dashboard/tiffin/customers">Subscribers</Link>
        <Link href="/dashboard/tiffin/job-cards">Job cards</Link>
      </nav>
      <h1>Subscriptions</h1>
      <p className="tiffin-muted">
        Standing weekday meals for your regular customers. Subscriptions need the Ordering plan.
      </p>
      <SubscriptionsManager
        key={outlet.id}
        outletId={outlet.id}
        currency={data.menu.outlet.currency}
        today={data.menu.outlet.today}
        customers={data.customers}
        combos={data.menu.combos}
        initialSubscriptions={data.subs}
      />
    </main>
  );
}
