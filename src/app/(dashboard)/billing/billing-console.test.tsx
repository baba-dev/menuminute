// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BillingConsole } from "./billing-console";
import { buildBillingPageView } from "@/modules/plans/billing-page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

const view = buildBillingPageView({
  organizationName: "Saffron",
  plan: "free",
  usage: null,
  intake: null,
  canManage: true,
  billing: {
    billingEnabled: true,
    kitchenCommerceEnabled: false,
    subscriptions: [],
    playSubscriptions: [],
    grants: [],
  },
});

const fetchMock = vi.fn();
beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  Element.prototype.scrollIntoView = vi.fn();
  window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as never;
});
afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe("Billing console purchase buttons", () => {
  it("tells an owner with an unverified email what to do instead of failing silently", async () => {
    render(
      <BillingConsole
        view={view}
        organizationId="org-1"
        playClient={false}
        emailVerified={false}
        email="owner@example.com"
      />
    );
    // Every plan card with a checkout action explains the blocker next to where the owner clicks.
    const prompts = screen.getAllByText(/verify your email/i);
    expect(prompts.length).toBeGreaterThan(0);
    const link = screen.getAllByRole("link", { name: /send the verification link/i })[0]!;
    expect(link.getAttribute("href")).toContain("/verify-email?email=owner%40example.com");
    expect(link.getAttribute("href")).toContain("next=%2Fbilling");
    // No checkout request is ever started for an unverified owner.
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("starts checkout for a verified owner and brings a server refusal into view", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ message: "Provider plan is not configured." }), { status: 422 })
    );
    render(
      <BillingConsole
        view={view}
        organizationId="org-1"
        playClient={false}
        emailVerified
        email="owner@example.com"
      />
    );
    fireEvent.click(screen.getAllByRole("button", { name: /Upgrade to Ordering/ })[0]!);
    expect(await screen.findByRole("alert")).toHaveTextContent("Provider plan is not configured.");
    expect(fetchMock).toHaveBeenCalledOnce();
    // The message sits above the plan grid; it must be scrolled to, not left off-screen.
    await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalled());
  });
});
