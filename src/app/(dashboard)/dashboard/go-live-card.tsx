import Link from "next/link";
import { ArrowRight, Check, Rocket, Upload } from "lucide-react";
import type { ReadinessCheck } from "@/modules/onboarding/readiness";

const STEPS = [
  { id: "dishes", title: "Add your dishes", hint: "Type them in or import a menu photo or PDF" },
  { id: "publish", title: "Publish your menu", hint: "One click makes it visible to guests" },
  { id: "qr", title: "Share your QR code", hint: "Print it for tables or send the link" },
] as const;

/**
 * Shown on the dashboard until the menu is public. New outlets are private drafts by design, and
 * nothing goes live until the owner publishes, so this makes that last step impossible to miss.
 */
export function GoLiveCard({
  checks,
  outletName,
}: {
  checks: ReadinessCheck[];
  outletName: string;
}) {
  const done = (id: string) => checks.find((c) => c.id === id)?.complete === true;
  const current = STEPS.find((s) => !done(s.id));
  if (!current) return null;
  const publishNext = current.id === "publish";
  const doneCount = STEPS.filter((s) => done(s.id)).length;
  return (
    <section className="mm-golive" aria-labelledby="mm-golive-title">
      <div className="mm-golive-copy">
        <span className="mm-golive-eyebrow">
          <Rocket size={14} aria-hidden="true" /> Not live yet · {doneCount} of {STEPS.length} done
        </span>
        <h2 id="mm-golive-title">
          {publishNext
            ? `${outletName} is one click from going live`
            : `Let's get ${outletName} in front of guests`}
        </h2>
        <p>
          {publishNext
            ? "Your dishes are ready. Until you publish, guests who scan your QR code see nothing."
            : "New restaurants start as private drafts. Add a dish and publish, and your public menu is live in minutes."}
        </p>
        <div className="mm-golive-actions">
          <Link
            href={current.id === "qr" ? "/dashboard/qr-codes" : "/dashboard/menu"}
            className="mm-dashboard-button mm-dashboard-button--primary"
          >
            {publishNext
              ? "Review & publish"
              : current.id === "qr"
                ? "Get your QR code"
                : "Add your first dish"}{" "}
            <ArrowRight size={17} aria-hidden="true" />
          </Link>
          <Link href="/dashboard/get-started" className="mm-golive-secondary">
            View full checklist
          </Link>
          {current.id === "dishes" && (
            <Link href="/dashboard/menu/import" className="mm-golive-secondary">
              <Upload size={16} aria-hidden="true" /> Import an existing menu
            </Link>
          )}
        </div>
      </div>
      <ol className="mm-golive-steps" aria-label="Go-live steps">
        {STEPS.map((step, index) => {
          const state = done(step.id) ? "done" : step.id === current.id ? "current" : "todo";
          return (
            <li
              key={step.id}
              data-state={state}
              aria-current={state === "current" ? "step" : undefined}
            >
              <span className="mm-golive-dot" aria-hidden="true">
                {state === "done" ? <Check size={15} /> : index + 1}
              </span>
              <span>
                <strong>{step.title}</strong>
                <small>{state === "done" ? "Done" : step.hint}</small>
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
