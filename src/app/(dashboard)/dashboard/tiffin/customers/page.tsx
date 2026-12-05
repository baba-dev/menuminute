import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import { getDefaultOrActiveRestaurant } from "@/modules/restaurants/service";
import { listCustomers } from "@/modules/tiffin/customers";
import { tiffinNavEnabled } from "@/modules/tiffin/dashboard-access";
import { listAreas, readTiffinMenu } from "@/modules/tiffin/service";
import { CustomersManager } from "./customers-manager";
import "../tiffin.css";

export const metadata: Metadata = {
  title: "Subscribers | MenuMinute",
  robots: { index: false, follow: false },
};

export default async function TiffinCustomersPage() {
  const session = await auth();
  if (!session?.user.id) redirect("/login");
  const outlet = await getDefaultOrActiveRestaurant(session.user.id, session.activeOutletId);
  if (!outlet) redirect("/onboarding");
  if (!tiffinNavEnabled(outlet.outletType)) notFound();
  const actor = { userId: session.user.id, sessionId: session.session.id };
  let data: {
    customers: Awaited<ReturnType<typeof listCustomers>>;
    areas: Awaited<ReturnType<typeof listAreas>>;
    menu: Awaited<ReturnType<typeof readTiffinMenu>>;
  };
  try {
    const [customers, areas, menu] = await Promise.all([
      listCustomers(actor, outlet.id),
      listAreas(actor, outlet.id),
      readTiffinMenu(actor, outlet.id),
    ]);
    data = { customers, areas, menu };
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    if (error instanceof ForbiddenError)
      return (
        <main className="tiffin-shell">
          <h1>Subscribers</h1>
          <p className="tiffin-muted" role="alert">
            You do not have permission to view subscribers.
          </p>
        </main>
      );
    throw error;
  }
  return (
    <main className="tiffin-shell">
      <nav aria-label="Breadcrumb" className="tiffin-crumbs">
        <Link href="/dashboard/tiffin">Tiffin menu</Link>
        <Link href="/dashboard/tiffin/subscriptions">Subscriptions</Link>
      </nav>
      <h1>Subscribers</h1>
      <p className="tiffin-muted">
        Keep your regular customers, record the payments they make outside the app, and give each a
        private link to skip or pause meals. Subscribers need the Ordering plan.
      </p>
      <CustomersManager
        key={outlet.id}
        outletId={outlet.id}
        currency={data.menu.outlet.currency}
        areas={data.areas}
        initialCustomers={data.customers}
      />
    </main>
  );
}
