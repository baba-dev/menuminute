"use client";

import { useEffect, useRef } from "react";
import type { FoodKind } from "@/modules/food-encyclopedia/contracts";

function emit(event: "article_view" | "signup_click", kind: FoodKind, slug: string) {
  void fetch("/api/atlas/events", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ event, kind, slug }),
    keepalive: true,
  }).catch(() => undefined);
}
export function AtlasArticleView({ kind, slug }: { kind: FoodKind; slug: string }) {
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    emit("article_view", kind, slug);
  }, [kind, slug]);
  return null;
}
export function AtlasSignupLink({
  kind,
  slug,
  enabled,
  children,
}: {
  kind: FoodKind;
  slug: string;
  enabled: boolean;
  children: React.ReactNode;
}) {
  const href =
    "/register?utm_source=atlas&utm_medium=editorial&utm_campaign=food_encyclopedia" +
    (enabled ? "&next=" + encodeURIComponent("/onboarding?atlas=1") : "");
  return (
    <a
      className="atlas-button"
      href={href}
      onClick={() => {
        if (enabled) emit("signup_click", kind, slug);
      }}
    >
      {children}
    </a>
  );
}
