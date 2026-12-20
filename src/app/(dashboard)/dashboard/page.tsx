import { Suspense, type ReactNode } from "react";
import { GoLiveCard } from "./go-live-card";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import {
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChefHat,
  Clock3,
  FilePenLine,
  Globe2,
  Layers3,
  Plus,
  QrCode,
  UtensilsCrossed,
} from "lucide-react";
import { auth } from "@/lib/auth";
import { ThemedArtwork } from "@/components/onboarding/themed-artwork";
import "@/components/onboarding/onboarding-wizard.css";
import { getDefaultOrActiveRestaurant } from "@/modules/restaurants/service";
import {
  dashboardMenuRows,
  dashboardPublicProjection,
  dashboardQrRows,
} from "@/modules/menu-product/dashboard-data";
import { dashboardSummary, preferredMenuQr } from "@/modules/menu-product/dashboard-summary";
import { outletSetupReadiness } from "@/modules/onboarding/readiness";
import { DashboardTooltip } from "./dashboard-tooltip";
import { dashboardPulseSnapshot } from "@/modules/menu-product/dashboard-optional-pulse";
import { DashboardServicePulse } from "./dashboard-service-pulse";
import { MiseEnPlaceEmpty } from "@/components/ui/tactile-elements";
import { DishAvailabilityDialog } from "./dish-availability-dialog";
import { dishImageSrc } from "@/modules/menu-product/dish-artwork";
import "./dashboard-operations.css";
import { getServicePeriodText, outletHour } from "@/lib/service-period";
import { withOutlet } from "@/modules/tenancy/service";
import { ForbiddenError } from "@/lib/errors";
import { getOutletFloorMatrix } from "@/modules/hospitality/floor-matrix";
import { getFloorOverview } from "@/modules/hospitality/floor-service";
import { getTodayPulse } from "@/modules/dashboard/today-pulse";
import { TodayPulseBento } from "@/components/dashboard/pulse/today-pulse";
import { TableFloorMatrix } from "@/components/dashboard/table-floor-matrix";
import { ServiceRequestsPanel } from "@/components/dashboard/service-requests-panel";
import { env } from "@/lib/config/env";
import {
  defaultDashboardLayout,
  resolveDashboardLayout,
  type DashboardLayout,
  type DashboardWidgetId,
} from "@/modules/dashboard/layout";
import { readDashboardLayout } from "@/modules/dashboard/layout-preference";
import { DashboardLayoutEditor } from "./dashboard-layout-editor";
import { ShiftSummaryDialog } from "./shift-summary-dialog";
import { PlanBento } from "@/components/plans/plan-bento";
import { buildBentoView } from "@/modules/plans/bento";
import { getPlanSnapshot } from "@/modules/plans/usage";

export const metadata: Metadata = {
  title: "Restaurant overview",
  description: "Your private, outlet-specific menu and publishing workspace.",
};

const artwork = "/brand/dashboard/editorial/";

export default async function DashboardPage() {
  const session = await auth();
  if (!session?.user.id) redirect("/login");
  const actor = { userId: session.user.id };
  const outlet = await getDefaultOrActiveRestaurant(actor.userId, session.activeOutletId);

  if (!outlet) {
    return (
      <div className="mm-dashboard mm-dashboard-empty">
        <ThemedArtwork
          name="empty-outlet"
          width={720}
          height={540}
          className="wizard-empty-artwork"
        />
        <MiseEnPlaceEmpty
          title="Aprons tied, knives sharpened."
          description="Every great restaurant begins with its first outlet. Set up your dining room and kitchen to publish a permanent QR menu."
          action={
            <Link href="/start" className="mm-dashboard-button mm-dashboard-button--primary">
              Set up an outlet <ArrowRight size={17} aria-hidden="true" />
            </Link>
          }
        />
      </div>
    );
  }

  // A layout is a presentation hint. If it cannot be read, show the default overview.
  const layout: DashboardLayout = await readDashboardLayout(actor.userId).catch(
    (error: unknown) => {
      console.error("[dashboard] Layout preference unavailable", {
        kind: error instanceof Error ? error.name : "unknown",
      });
      return defaultDashboardLayout;
    }
  );
  const visibleWidgets = resolveDashboardLayout(layout).filter((widget) => !widget.hidden);
  const isVisible = (id: DashboardWidgetId) => visibleWidgets.some((widget) => widget.id === id);

  // Only canonical, outlet-scoped rows and the immutable guest-facing projection
  // contribute to these values. Unsaved editor state is deliberately excluded.
  const [menus, codes] = await Promise.all([
    dashboardMenuRows(actor.userId, outlet.id),
    dashboardQrRows(actor.userId, outlet.id),
  ]);
  const primaryQr = preferredMenuQr(codes);
  const publicProjection = primaryQr
    ? await dashboardPublicProjection(primaryQr.destinationToken)
    : null;
  const stats = dashboardSummary(menus, codes, publicProjection);
  const setup = await outletSetupReadiness(actor, outlet);
  const hasSavedMenu = setup.checks.some((check) => check.id === "dishes" && check.complete);
  // An outlet with no dishes and nothing published is on its first visit, however it got here.
  const firstRun = !hasSavedMenu && !stats.hasPublicMenu;
  // The empty default menu every new outlet starts with is not "unpublished edits".
  const draftCount = hasSavedMenu ? stats.draftCount : 0;
  const nextSetupStep = setup.checks.find((check) => !check.complete);
  // Operational counters are optional. A failed order query must never hide the
  // independent menu, publishing and QR workspace for this authorized outlet.
  const kpis = [
    {
      label: "Published menus",
      value: stats.publishedMenuCount,
      detail: "Guest-visible releases",
      explanation:
        "Only committed menus in the currently accessible public release. Private drafts are excluded.",
      Icon: BookOpen,
    },
    {
      label: "Categories",
      value: stats.publishedCategoryCount,
      detail: "In your live menu",
      explanation:
        "Categories included in the current public release, excluding archived categories.",
      Icon: Layers3,
    },
    {
      label: "Dishes",
      value: stats.publishedDishCount,
      detail: "Published and visible",
      explanation: "Non-archived dishes in the published release, not unpublished editor changes.",
      Icon: ChefHat,
    },
    {
      label: "Active QR codes",
      value: stats.activeQrCount,
      detail: "Permanent menu links",
      explanation:
        "Active menu-purpose QR identities for this outlet. Revoked links and order QR codes are excluded.",
      Icon: QrCode,
    },
    {
      label: "Menus to publish",
      value: draftCount,
      detail: "With unpublished edits",
      explanation:
        "Counts menus with saved changes awaiting publication—not the number of individual edits.",
      Icon: FilePenLine,
    },
    {
      label: "Public menu status",
      value: stats.hasPublicMenu ? "Live" : "Not live",
      detail: stats.hasPublicMenu ? "Available to guests" : "Publish to go live",
      explanation:
        "Live means an active menu QR currently resolves to a committed guest-facing menu.",
      Icon: Globe2,
      positive: stats.hasPublicMenu,
    },
  ];
  const priorities = stats.hasPublicMenu
    ? [
        {
          title: "Add a new dish",
          detail: "Grow your menu with something special.",
          action: "Add dish",
          href: "/dashboard/menu",
          Icon: Plus,
        },
        {
          title: "Refine your menu",
          detail: "Update descriptions, prices or availability.",
          action: "Edit menu",
          href: "/dashboard/menu",
          Icon: UtensilsCrossed,
        },
        {
          title: "Share your QR",
          detail: "Download or print a permanent menu link.",
          action: "View QR",
          href: "/dashboard/qr-codes",
          Icon: QrCode,
        },
      ]
    : [
        {
          title: hasSavedMenu ? "Continue your saved menu" : "Create your first menu",
          detail: hasSavedMenu
            ? "Review your draft before publication."
            : "Add categories, dishes and prices.",
          action: hasSavedMenu ? "Continue draft" : "Menu Studio",
          href: "/dashboard/menu",
          Icon: Plus,
        },
        {
          title: "Prepare your QR codes",
          detail: "Check the links you will share with guests.",
          action: "View QR",
          href: "/dashboard/qr-codes",
          Icon: QrCode,
        },
        {
          title: "Preview and publish",
          detail: "Make your saved menu available to guests.",
          action: "Publish menu",
          href: "/dashboard/menu",
          Icon: CheckCircle2,
        },
      ];

  const servicePeriod = getServicePeriodText(outletHour(outlet.timezone));
  // Hidden widgets do not load their data.
  // The miniature floor reads the same overview as /dashboard/floor, plus the orders-only matrix
  // for unpaid totals. Each degrades independently.
  const [floorOverview, floorMatrix] = isVisible("floor")
    ? await Promise.all([
        getFloorOverview(actor, outlet.id).catch(() => null),
        getOutletFloorMatrix(actor, outlet.organizationId, outlet.id).catch(() => null),
      ])
    : [null, null];
  // The pulse bento is read-only and degrades to a restricted notice if its query fails.
  const todayPulse = isVisible("pulse")
    ? await getTodayPulse(
        actor,
        outlet.id,
        outlet.timezone ?? "UTC",
        outlet.currency ?? "INR"
      ).catch(() => null)
    : null;
  // Plan & billing widget: read-only, degrades to nothing if the snapshot cannot be read.
  const planSnapshot = isVisible("plan") ? await getPlanSnapshot(actor, outlet.id) : null;
  const planView = planSnapshot
    ? buildBentoView({
        plan: planSnapshot.plan,
        usage: planSnapshot.usage,
        intake: planSnapshot.intake,
        canManageBilling: planSnapshot.canManageBilling,
        lifecycle: planSnapshot.lifecycle,
        billingEnabled: env.RAZORPAY_ENABLED && !env.COMMUNITY_EDITION,
      })
    : null;
  const floorDueByTable = Object.fromEntries(
    (floorMatrix ?? []).map((row) => [
      row.id,
      {
        dueMinor: row.dueMinor,
        latestOrderId: row.latestOrderId,
        unpaidOrders: row.unpaidOrders,
        name: row.label ?? undefined,
      },
    ])
  );
  const canManageAvailability = publicProjection
    ? await withOutlet(actor, outlet.id, "menu.write", async () => true).catch((error: unknown) => {
        if (error instanceof ForbiddenError) return false;
        throw error;
      })
    : false;
  const availabilityItems = publicProjection?.outlet.versioned
    ? publicProjection.menus.flatMap((menu) =>
        menu.document.categories
          .filter((cat) => !cat.archived)
          .flatMap((cat) =>
            cat.items
              .filter((dish) => !dish.archived)
              .map((dish) => ({
                id: dish.id,
                menuId: menu.id,
                name: dish.name,
                category: cat.name,
                menuName: menu.document.name,
                imageSrc: dishImageSrc(dish),
                soldOut:
                  menu.overrides.find((override) => override.dishId === dish.id)?.soldOut ??
                  dish.soldOut,
                hasOtherRestrictions:
                  Boolean(dish.schedule) ||
                  (dish.variants.length > 0 && dish.variants.every((v) => !v.isAvailable)) ||
                  dish.addOnGroups.some(
                    (group) =>
                      group.options.filter((option) => option.isAvailable).length < group.min
                  ),
              }))
          )
      )
    : null;

  const widgetNodes: Record<DashboardWidgetId, ReactNode> = {
    kpis: (
      <section className="mm-dashboard-glance" aria-labelledby="mm-glance-title">
        <div className="mm-dashboard-section-heading">
          <h2 id="mm-glance-title" className="mm-dashboard-eyebrow">
            At a glance
          </h2>
          <span className="mm-dashboard-data-note">Published menu data · Current outlet</span>
        </div>
        <div className="mm-dashboard-kpis">
          {kpis.map(({ label, value, detail, explanation, Icon, ...rest }) => (
            <div className="mm-dashboard-kpi" key={label}>
              <div className="mm-dashboard-kpi-top">
                <span className="mm-dashboard-kpi-icon">
                  <Icon size={20} strokeWidth={1.9} aria-hidden="true" />
                </span>
                <span className="mm-dashboard-kpi-label">{label}</span>
                <DashboardTooltip label={label}>{explanation}</DashboardTooltip>
              </div>
              <strong
                className={
                  "mm-dashboard-kpi-value" +
                  ("positive" in rest && rest.positive ? " is-positive" : "")
                }
              >
                {typeof value === "number" ? new Intl.NumberFormat("en").format(value) : value}
              </strong>
              <span className="mm-dashboard-kpi-detail">{detail}</span>
            </div>
          ))}
        </div>
      </section>
    ),
    priorities: (
      <section className="mm-dashboard-priorities" aria-labelledby="mm-priorities-title">
        <div className="mm-dashboard-priorities-head">
          <div>
            <span className="mm-dashboard-eyebrow">Your next move</span>
            <h2 id="mm-priorities-title">Today’s priorities</h2>
            <p>A few quick actions to keep {outlet.name} fresh, accurate and guest-ready.</p>
            <p className="mm-dashboard-chef-note">
              Chef’s note ·{" "}
              {stats.hasPublicMenu
                ? stats.publishedDishCount + " published dishes. Check availability before service."
                : "Your first guest-facing menu is waiting to be published."}
            </p>
          </div>
          <Image
            src={artwork + "priorities-illustration.webp"}
            alt=""
            width={156}
            height={112}
            className="mm-dashboard-priorities-art"
          />
        </div>
        <ol className="mm-dashboard-priority-list">
          {priorities.map((item, index) => (
            <li className="mm-dashboard-priority" key={item.title}>
              <span className="mm-dashboard-priority-number" aria-hidden="true">
                {String(index + 1).padStart(2, "0")}
              </span>
              <div className="mm-dashboard-priority-copy">
                <strong>{item.title}</strong>
                <span>{item.detail}</span>
              </div>
              <Link href={item.href} className="mm-dashboard-priority-action">
                {item.action} <ArrowRight size={16} aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ol>
        <Link href="/dashboard/menu" className="mm-dashboard-publish">
          <span className="mm-dashboard-publish-icon">
            <FilePenLine size={22} aria-hidden="true" />
          </span>
          <span>
            <strong>
              {draftCount > 0
                ? "Review & publish changes"
                : stats.hasPublicMenu
                  ? "Keep your menu fresh"
                  : "Create & publish your menu"}
            </strong>
            <small>
              {draftCount > 0
                ? draftCount +
                  (draftCount === 1 ? " menu has" : " menus have") +
                  " unpublished changes."
                : stats.hasPublicMenu
                  ? "Your current release is live. Edit whenever you need."
                  : "Create your first guest-facing release."}
            </small>
          </span>
          <ArrowRight className="mm-dashboard-publish-arrow" size={22} aria-hidden="true" />
        </Link>
      </section>
    ),
    dispatch: (
      <Suspense
        fallback={
          <section className="mm-dashboard-operations" role="status">
            <span className="mm-dashboard-eyebrow">SERVICE ACTIVITY</span>
            <h2>What needs attention now</h2>
            <p>Checking this outlet’s latest order activity…</p>
          </section>
        }
      >
        <ServicePulseSection
          userId={actor.userId}
          outletId={outlet.id}
          organizationId={outlet.organizationId}
          timezone={outlet.timezone}
        />
      </Suspense>
    ),
    health: (
      <section className="mm-dashboard-health" aria-labelledby="mm-health-title">
        <div className="mm-dashboard-health-head">
          <div>
            <span className="mm-dashboard-eyebrow">{outlet.name}</span>
            <h2 id="mm-health-title">Outlet health &amp; publishing status</h2>
            <p>
              {stats.hasPublicMenu
                ? "Your current menu is available to guests."
                : "Finish publishing to make your menu available to guests."}
            </p>
          </div>
          <Image
            src={artwork + "outlet-health-illustration.webp"}
            alt=""
            width={86}
            height={103}
            className="mm-dashboard-health-art"
          />
        </div>
        <dl className="mm-dashboard-health-rows">
          <div className="mm-dashboard-health-row">
            <BookOpen size={20} aria-hidden="true" />
            <div>
              <dt>Menu publish status</dt>
              <dd>
                {stats.hasPublicMenu
                  ? "A committed public release is available"
                  : "No public release available yet"}
              </dd>
            </div>
            <HealthBadge good={stats.hasPublicMenu} goodLabel="Live" otherLabel="Pending" />
          </div>
          <div className="mm-dashboard-health-row">
            <QrCode size={20} aria-hidden="true" />
            <div>
              <dt>QR codes</dt>
              <dd>
                {stats.activeQrCount +
                  (stats.activeQrCount === 1
                    ? " active permanent link"
                    : " active permanent links")}
              </dd>
            </div>
            <HealthBadge
              good={stats.activeQrCount > 0}
              goodLabel="Active"
              otherLabel="None active"
            />
          </div>
          <div className="mm-dashboard-health-row">
            <Globe2 size={20} aria-hidden="true" />
            <div>
              <dt>Menu visibility</dt>
              <dd>
                {stats.hasPublicMenu
                  ? "Accessible through your active menu link"
                  : "Private until publication"}
              </dd>
            </div>
            <HealthBadge good={stats.hasPublicMenu} goodLabel="Public" otherLabel="Private" />
          </div>
          <div className="mm-dashboard-health-row mm-dashboard-health-row--progress">
            <CheckCircle2 size={20} aria-hidden="true" />
            <div>
              <dt>
                Menu launch setup{" "}
                <DashboardTooltip label="Setup completion">
                  Outlet configured, menu created, public release and active QR code. This does not
                  measure ordering, staff or payment readiness. Each verified step counts equally.
                </DashboardTooltip>
              </dt>
              <dd>
                {setup.completed} of {setup.total} essentials completed
              </dd>
              <progress
                max={setup.total}
                value={setup.completed}
                aria-label="Outlet setup progress"
              />
            </div>
            <strong>{setup.percent}%</strong>
          </div>
        </dl>
        <div className="mm-dashboard-setup-foot">
          <span>
            <Check size={15} aria-hidden="true" />{" "}
            {setup.checks.filter((check) => check.complete).length} verified steps
          </span>
          <Link href="/dashboard/settings">
            Outlet settings <ArrowRight size={15} aria-hidden="true" />
          </Link>
        </div>
      </section>
    ),
    floor: (
      <TableFloorMatrix
        overview={floorOverview}
        dueByTable={floorDueByTable}
        currency={outlet.currency ?? "INR"}
        timezone={outlet.timezone ?? undefined}
      />
    ),
    pulse: <TodayPulseBento pulse={todayPulse} />,
    plan: planView ? <PlanBento view={planView} /> : null,
    serviceRequests: (
      <ServiceRequestsPanel
        organizationId={outlet.organizationId}
        outletId={outlet.id}
        timezone={outlet.timezone}
      />
    ),
  };

  return (
    <div className="mm-dashboard product" data-testid="editorial-dashboard">
      <header className="mm-dashboard-hero">
        <div className="mm-dashboard-hero-copy">
          <span className="mm-dashboard-eyebrow">
            {servicePeriod.period} · {servicePeriod.greeting}
          </span>
          {firstRun ? (
            <>
              <h1>
                <span className="mm-hero-line">Your restaurant is ready.</span>{" "}
                <span className="mm-hero-line">Let’s add your first dish.</span>
              </h1>
              <p>
                Welcome to <strong>{outlet.name}</strong>. A few dishes and one publish make your QR
                menu live for guests.
                <br />
                <span className="opacity-90">{servicePeriod.subtext}</span>
              </p>
            </>
          ) : (
            <>
              <h1>
                <span className="mm-hero-line">Make something</span>{" "}
                <span className="mm-hero-line">delicious today.</span>
              </h1>
              <p>
                Welcome back to <strong>{outlet.name}</strong>.<br />
                <span className="opacity-90">{servicePeriod.subtext}</span>
              </p>
            </>
          )}
          {outlet.isDemoData && <span className="mm-dashboard-demo">Demo outlet</span>}
          <div className="mm-dashboard-hero-actions">
            <Link
              href="/dashboard/menu"
              className="mm-dashboard-button mm-dashboard-button--primary"
            >
              Open Menu Studio <ArrowRight size={17} aria-hidden="true" />
            </Link>
            <DishAvailabilityDialog
              key={outlet.id}
              outletId={outlet.id}
              outletName={outlet.name}
              items={availabilityItems}
              canManage={canManageAvailability}
            />
            {env.AI_ASSISTANT_READ_ONLY_ENABLED && (
              <ShiftSummaryDialog
                key={"shift-" + outlet.id}
                organizationId={outlet.organizationId}
                outletId={outlet.id}
                outletName={outlet.name}
                timezone={outlet.timezone}
              />
            )}
            <DashboardLayoutEditor
              initialLayout={layout}
              presentWidgets={visibleWidgets.map((widget) => widget.id)}
            />
          </div>
        </div>
      </header>

      <div className="mm-dashboard-body">
        {nextSetupStep && ["dishes", "publish", "qr"].includes(nextSetupStep.id) && (
          <GoLiveCard checks={setup.checks} outletName={outlet.name} />
        )}
        {nextSetupStep && !["dishes", "publish", "qr"].includes(nextSetupStep.id) && (
          <section className="mm-setup-card" aria-labelledby="mm-setup-card-title">
            <div>
              <h2 id="mm-setup-card-title">
                Finish setting up · {setup.completed} of {setup.total} done
              </h2>
              <progress
                max={setup.total}
                value={setup.completed}
                aria-label="Setup checklist progress"
              />
              <p>
                Next: <strong>{nextSetupStep.label}</strong>. {nextSetupStep.description}
              </p>
            </div>
            <div className="mm-setup-card-actions">
              <Link
                href={nextSetupStep.href}
                className="mm-dashboard-button mm-dashboard-button--primary"
              >
                Continue setup <ArrowRight size={17} aria-hidden="true" />
              </Link>
              <Link href="/dashboard/get-started" className="mm-setup-card-link">
                View full checklist
              </Link>
            </div>
          </section>
        )}
        <div id="mm-dashboard-layout-panel" />
        <div className="mm-widget-grid">
          {visibleWidgets
            .filter((widget) => widget.id !== "plan" || widgetNodes.plan)
            .map((widget) => (
              <div key={widget.id} className="mm-widget" data-widget={widget.id}>
                {widgetNodes[widget.id]}
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}

/** Status is carried by an icon and a word as well as colour. */
function HealthBadge({
  good,
  goodLabel,
  otherLabel,
}: {
  good: boolean;
  goodLabel: string;
  otherLabel: string;
}) {
  return (
    <span className={"mm-dashboard-health-badge" + (good ? " is-good" : "")}>
      {good ? <Check size={13} aria-hidden="true" /> : <Clock3 size={13} aria-hidden="true" />}
      <span className="mm-badge-text">{good ? goodLabel : otherLabel}</span>
    </span>
  );
}

async function ServicePulseSection({
  userId,
  outletId,
  organizationId,
  timezone,
}: {
  userId: string;
  outletId: string;
  organizationId: string;
  timezone: string;
}) {
  const snapshot = await dashboardPulseSnapshot({ userId }, organizationId, outletId);
  return (
    <DashboardServicePulse
      key={outletId}
      outletId={outletId}
      timezone={timezone}
      initial={snapshot}
    />
  );
}
