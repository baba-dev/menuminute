import { formatPublicMinor } from "@/components/tiffin/public-format";
import type { JobCard } from "@/modules/tiffin/job-cards";

export const JOB_CARD_VIEWS = ["prep", "packing", "route"] as const;
export type JobCardView = (typeof JOB_CARD_VIEWS)[number];

const MODE_LABEL: Record<string, string> = { pickup: "Pickup", delivery: "Delivery" };

function Quantities({ rows }: { rows: { label: string; quantity: number }[] }) {
  return (
    <table>
      <thead>
        <tr>
          <th scope="col">Item</th>
          <th scope="col">Quantity</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.label}>
            <th scope="row">{row.label}</th>
            <td>{row.quantity}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Prep({ card }: { card: JobCard }) {
  return (
    <>
      <h3>Combos to prepare</h3>
      {card.prep.combos.length === 0 ? (
        <p className="tiffin-empty">No bookings for this meal yet.</p>
      ) : (
        <Quantities rows={card.prep.combos.map((c) => ({ label: c.name, quantity: c.quantity }))} />
      )}
      {card.prep.dishes.length > 0 ? (
        <>
          <h3>Dish totals</h3>
          <Quantities rows={card.prep.dishes} />
        </>
      ) : null}
      {card.prep.addons.length > 0 ? (
        <>
          <h3>Add-ons</h3>
          <Quantities rows={card.prep.addons} />
        </>
      ) : null}
    </>
  );
}

function Packing({ card }: { card: JobCard }) {
  if (card.packing.length === 0) return <p className="tiffin-empty">Nothing to pack yet.</p>;
  return (
    <table>
      <thead>
        <tr>
          <th scope="col">Order</th>
          <th scope="col">Customer</th>
          <th scope="col">Pack</th>
          <th scope="col">How</th>
        </tr>
      </thead>
      <tbody>
        {card.packing.map((row) => (
          <tr key={row.orderNumber}>
            <th scope="row">#{row.orderNumber}</th>
            <td>
              {row.customerName ?? "Guest"}
              {row.pending ? <span className="tiffin-badge"> Not yet accepted</span> : null}
              {row.notes ? <div className="tiffin-hint">Note: {row.notes}</div> : null}
            </td>
            <td>
              <ul className="tiffin-list">
                {row.lines.map((line, i) => (
                  <li key={i}>
                    {line.quantity} × {line.name}
                    {line.summary ? ` (${line.summary} each)` : ""}
                    {line.addons.length > 0 ? ` + ${line.addons.join(", ")}` : ""}
                  </li>
                ))}
              </ul>
            </td>
            <td>{MODE_LABEL[row.fulfillmentMode] ?? row.fulfillmentMode}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Route({ card, currency }: { card: JobCard; currency: string }) {
  if (card.routeLocked) {
    return (
      <p className="tiffin-notice" role="note">
        The delivery route list, printing and share links are part of the Ordering plan. Prep totals
        and the packing list stay free.
      </p>
    );
  }
  if (card.routeRestricted || card.route === null) {
    return (
      <p className="tiffin-notice" role="note">
        Your role cannot see customer phone numbers and addresses. Ask an owner or manager for the
        route list.
      </p>
    );
  }
  if (card.route.length === 0) return <p className="tiffin-empty">No deliveries for this meal.</p>;
  return (
    <>
      {card.route.map((group) => (
        <section key={group.areaName ?? "none"} aria-label={group.areaName ?? "No area"}>
          <h3>{group.areaName ?? "No area"}</h3>
          <table>
            <thead>
              <tr>
                <th scope="col">Order</th>
                <th scope="col">Customer</th>
                <th scope="col">Address</th>
                <th scope="col">Amount due</th>
              </tr>
            </thead>
            <tbody>
              {group.stops.map((stop) => (
                <tr key={stop.orderNumber}>
                  <th scope="row">#{stop.orderNumber}</th>
                  <td>
                    {stop.customerName ?? "Guest"}
                    {stop.customerPhone ? <div>{stop.customerPhone}</div> : null}
                  </td>
                  <td>
                    {stop.address}
                    {stop.notes ? <div className="tiffin-hint">Note: {stop.notes}</div> : null}
                  </td>
                  <td>
                    {stop.paymentStatus === "paid"
                      ? "Paid"
                      : formatPublicMinor(stop.amountDueMinor, currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </>
  );
}

/** Pure render of one job card view. Customer data appears only when the service returned it. */
export function JobCardView({
  card,
  view,
  title,
  currency,
}: {
  card: JobCard;
  view: JobCardView;
  title: string;
  currency: string;
}) {
  return (
    <article className="tiffin-sheet" aria-label={title}>
      <h2>{title}</h2>
      <p className="tiffin-muted">
        {card.meals} meal{card.meals === 1 ? "" : "s"} · {card.bookingCount} booking
        {card.bookingCount === 1 ? "" : "s"}
      </p>
      {card.locked ? (
        <p className="tiffin-notice" role="note">
          Booking for this meal has closed, so these numbers are final apart from cancellations.
        </p>
      ) : (
        <p className="tiffin-notice" role="note">
          Booking is still open until {card.cutoffAt.replace("T", " ").replace(":00Z", " UTC")};
          more bookings can still arrive.
        </p>
      )}
      {card.pendingCount > 0 ? (
        <p className="tiffin-notice" role="status">
          {card.pendingCount} booking{card.pendingCount === 1 ? " is" : "s are"} not yet accepted
          and included below.
        </p>
      ) : null}
      {card.prepStale ? (
        <p className="tiffin-form-error" role="alert">
          A combo was edited after some bookings were made, so dish totals follow the new recipe.
          Check the booked summaries in the packing list before you cook.
        </p>
      ) : null}
      {card.truncated ? (
        <p className="tiffin-form-error" role="alert">
          This day has {card.bookingCount} bookings. Packing and route list the first 500 only; prep
          totals include every booking.
        </p>
      ) : null}
      {view === "prep" ? <Prep card={card} /> : null}
      {view === "packing" ? <Packing card={card} /> : null}
      {view === "route" ? <Route card={card} currency={currency} /> : null}
    </article>
  );
}
