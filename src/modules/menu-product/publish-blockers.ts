/**
 * Why a menu publish can be refused, in words an owner can act on.
 *
 * `app_private.menu_command` raises terse messages (migration 0005). `domainError` collapses every
 * SQLSTATE 22023 into one generic string, so before this module owners saw "Invalid domain change"
 * and a menu that silently stayed private. The ids below are the stable contract between the
 * service (which maps the database message), the API (`blockerId`) and the studio UI.
 */
export type PublishBlockerId =
  "no_active_dish" | "media_not_approved" | "currency_mismatch" | "menu_archived";

/** `tab` opens a Menu Studio tab; `href` navigates. A step never changes data by itself. */
export type PublishBlockerStep = { label: string; tab?: string; href?: string };

export type PublishBlocker = {
  id: PublishBlockerId;
  title: string;
  why: string;
  steps: PublishBlockerStep[];
};

export const PUBLISH_BLOCKERS: Record<PublishBlockerId, PublishBlocker> = {
  no_active_dish: {
    id: "no_active_dish",
    title: "Add at least one dish before publishing",
    why: "Guests would open an empty page, so a menu needs one visible dish in a visible section first.",
    steps: [
      { label: "Open the Dishes tab and add a dish, or import your existing menu", tab: "dishes" },
      { label: "Make sure the dish and its section are not archived" },
      { label: "Save the draft, then publish again" },
    ],
  },
  media_not_approved: {
    id: "media_not_approved",
    title: "A dish photo is not ready yet",
    why: "Only approved, fully processed photos can go public. A dish points at a photo that is still processing, failed, or was never approved.",
    steps: [
      { label: "Open the Media tab and wait for processing to finish, or re-upload", tab: "media" },
      { label: "Approve each photo you want guests to see", tab: "media" },
      { label: "Or remove the photo from the dish and publish without it", tab: "dishes" },
    ],
  },
  currency_mismatch: {
    id: "currency_mismatch",
    title: "This menu's currency does not match an assigned outlet",
    why: "Prices are never converted automatically. Every outlet the menu is assigned to must use the menu's currency.",
    steps: [
      {
        label: "Open the Assignments tab and unassign the outlet with another currency",
        tab: "assignments",
      },
      { label: "Or create a separate menu priced in that outlet's currency" },
      { label: "Check the outlet's currency in settings", href: "/dashboard/settings" },
    ],
  },
  menu_archived: {
    id: "menu_archived",
    title: "This menu is archived",
    why: "Archived menus cannot be published until they are restored.",
    steps: [{ label: "Restore the menu from the menu list, then publish again" }],
  },
};

/** Database messages raised by the publish action, mapped to their blocker. */
const BY_DB_MESSAGE: Record<string, PublishBlockerId> = {
  "Active dish required": "no_active_dish",
  "Approved scoped media required": "media_not_approved",
  "Currency mismatch": "currency_mismatch",
};

export function publishBlockerFromMessage(message: unknown): PublishBlocker | null {
  if (typeof message !== "string") return null;
  const id = BY_DB_MESSAGE[message];
  return id ? PUBLISH_BLOCKERS[id] : null;
}

export function isPublishBlockerId(value: unknown): value is PublishBlockerId {
  return typeof value === "string" && Object.hasOwn(PUBLISH_BLOCKERS, value);
}

type DocLike = {
  currency?: string;
  categories?: Array<{ archived?: boolean; items?: Array<{ archived?: boolean }> }>;
};

/**
 * Checks the studio can make from the draft alone, so the publish dialog can warn before a
 * round trip. The database stays the authority: this never replaces its checks.
 */
export function publishPreflight(doc: DocLike, outletCurrency?: string): PublishBlocker[] {
  const found: PublishBlocker[] = [];
  const hasActiveDish = (doc.categories ?? []).some(
    (c) => !c.archived && (c.items ?? []).some((i) => !i.archived)
  );
  if (!hasActiveDish) found.push(PUBLISH_BLOCKERS.no_active_dish);
  if (outletCurrency && doc.currency && doc.currency !== outletCurrency)
    found.push(PUBLISH_BLOCKERS.currency_mismatch);
  return found;
}
