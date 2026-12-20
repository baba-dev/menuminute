"use client";
import Link from "next/link";
import { AlertTriangle, ArrowRight } from "lucide-react";
import type { PublishBlocker } from "@/modules/menu-product/publish-blockers";

/** Explains why a menu is not public and what to do, one step at a time. */
export function PublishBlockedPanel({
  blockers,
  onTab,
  onDismiss,
  tone = "refused",
}: {
  blockers: PublishBlocker[];
  onTab: (tab: string) => void;
  onDismiss?: () => void;
  tone?: "refused" | "warning";
}) {
  if (blockers.length === 0) return null;
  return (
    <section
      className="publish-blocked"
      data-tone={tone}
      role={tone === "refused" ? "alert" : "status"}
      aria-labelledby="publish-blocked-title"
    >
      <header>
        <AlertTriangle size={20} aria-hidden="true" />
        <div>
          <h2 id="publish-blocked-title">
            {tone === "refused" ? "Your menu is still private" : "Fix this before publishing"}
          </h2>
          <p>
            {tone === "refused"
              ? "Nothing went public and your draft is safe. Here is what to fix:"
              : "Publishing will be refused until this is sorted:"}
          </p>
        </div>
        {onDismiss && (
          <button type="button" className="publish-blocked-dismiss" onClick={onDismiss}>
            Dismiss
          </button>
        )}
      </header>
      {blockers.map((b) => (
        <article key={b.id} className="publish-blocked-item">
          <h3>{b.title}</h3>
          <p>{b.why}</p>
          <ol>
            {b.steps.map((step) => (
              <li key={step.label}>
                {step.tab ? (
                  <button type="button" onClick={() => onTab(step.tab!)}>
                    {step.label} <ArrowRight size={14} aria-hidden="true" />
                  </button>
                ) : step.href ? (
                  <Link href={step.href}>
                    {step.label} <ArrowRight size={14} aria-hidden="true" />
                  </Link>
                ) : (
                  <span>{step.label}</span>
                )}
              </li>
            ))}
          </ol>
        </article>
      ))}
    </section>
  );
}
