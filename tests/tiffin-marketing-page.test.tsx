// @vitest-environment jsdom
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";

vi.mock("@/components/marketing/pages/marketing-page-shell", () => ({
  MarketingPageShell: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

import TiffinPage, { metadata } from "../src/app/tiffin/page";
import { tiffinPage } from "../src/content/marketing/tiffin";

afterEach(cleanup);

describe("/tiffin sales page", () => {
  it("leads with the promise and two clear calls to action", () => {
    render(<TiffinPage />);
    expect(
      screen.getByRole("heading", { level: 1, name: "Run your tiffin business from one link." })
    ).toBeTruthy();
    const start = screen.getAllByRole("link", { name: /Start free/ });
    expect(start.length).toBeGreaterThanOrEqual(3);
    for (const link of start) expect(link.getAttribute("href")).toBe("/register");
    expect(screen.getByRole("link", { name: "See how a day works" }).getAttribute("href")).toBe(
      "#day"
    );
    expect(document.getElementById("day")).toBeTruthy();
  });

  it("labels the cooking list and the day as illustrative", () => {
    render(<TiffinPage />);
    expect(screen.getByText(/Illustrative example of a cooking list/)).toBeTruthy();
    expect(screen.getByText(/Illustrative example\. Not a customer story/)).toBeTruthy();
  });

  it("shows the real plan split and prices in an accessible table", () => {
    render(<TiffinPage />);
    const table = screen.getByRole("table", { name: /Free and Ordering plans/ });
    expect(within(table).getByText("₹0")).toBeTruthy();
    expect(within(table).getByText("₹119 / month")).toBeTruthy();
    expect(within(table).getByText(/\$5 \/ month/)).toBeTruthy();
    const route = within(table).getByRole("row", { name: /Delivery route list/ });
    expect(
      within(route)
        .getAllByText(/Not included|Included/)
        .map((n) => n.textContent)
    ).toEqual(["Not included", "Included"]);
    const weekly = within(table).getByRole("row", { name: /Weekly menus and combos/ });
    expect(within(weekly).getAllByText("Included")).toHaveLength(2);
    expect(screen.getByText(/doesn’t take payments for you/)).toBeTruthy();
  });

  it("answers the honest questions, including what it does not do", () => {
    render(<TiffinPage />);
    expect(screen.getByText("Can customers pay online?")).toBeTruthy();
    expect(screen.getByText(/Not through MenuMinute/)).toBeTruthy();
    expect(screen.getByText(/with no live tracking/)).toBeTruthy();
    expect(screen.getByText(/online booking pauses/)).toBeTruthy();
  });

  it("emits FAQ and breadcrumb structured data that matches the visible FAQ", () => {
    const { container } = render(<TiffinPage />);
    const blocks = [...container.querySelectorAll('script[type="application/ld+json"]')].map((n) =>
      JSON.parse(n.textContent ?? "{}")
    );
    const faq = blocks.find((b) => b["@type"] === "FAQPage");
    expect(faq.mainEntity).toHaveLength(tiffinPage.faqs.length);
    expect(faq.mainEntity[0].name).toBe(tiffinPage.faqs[0]!.question);
    expect(blocks.some((b) => b["@type"] === "BreadcrumbList")).toBe(true);
  });

  it("sets canonical metadata for /tiffin", () => {
    expect(metadata.alternates?.canonical).toBe("/tiffin");
    expect(String(metadata.title)).toContain("Tiffin");
    expect(String(metadata.description).length).toBeGreaterThan(90);
  });

  it("makes no claims the product cannot back", () => {
    const text = JSON.stringify(tiffinPage);
    expect(text).not.toMatch(/\d+\s?%/); // no percentage results
    expect(text).not.toMatch(/guarantee|testimonial says|best|#1|fastest|instantly/i);
    expect(text).not.toMatch(/allergen|nutrition|healthy|halal|vegan|gluten/i);
    expect(text).not.toMatch(/real-time|rider app|track your delivery|pay online with/i);
    expect(text).not.toMatch(/save[sd]?\s+\d|\d+\s+hours/i); // no time-saved numbers
    // The only mention of tracking is a negation.
    const mentions = [...text.matchAll(/.{0,20}tracking/gi)].map((m) => m[0]);
    expect(mentions.length).toBeGreaterThan(0);
    for (const mention of mentions) expect(mention).toMatch(/no live tracking/i);
  });
});
