// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { GetTheApp } from "../src/components/marketing/get-the-app/get-the-app";
import { PLAY_STORE_URL } from "../src/lib/pwa/play-store";

describe("GetTheApp homepage section", () => {
  it("links the Google Play listing and the web-app install guide", () => {
    render(<GetTheApp playQrDataUrl="data:image/png;base64,AAAA" />);
    expect(PLAY_STORE_URL).toBe(
      "https://play.google.com/store/apps/details?id=com.bababuilds.menuminute"
    );
    expect(screen.getByRole("link", { name: /google play/i }).getAttribute("href")).toBe(
      PLAY_STORE_URL
    );
    expect(screen.getByRole("link", { name: /install the web app/i }).getAttribute("href")).toBe(
      "/app#web-app"
    );
    expect(screen.getByRole("img", { name: /google play/i })).toBeTruthy();
  });
});
