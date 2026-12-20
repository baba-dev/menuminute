import { describe, expect, it, vi } from "vitest";
import { discoverSources } from "@/modules/food-encyclopedia/discover-sources";

describe("Atlas bounded source discovery", () => {
  it("uses the fixed endpoint and only returns deduplicated approved HTTPS leads", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          web: {
            results: [
              {
                title: "<b>Rice</b>",
                url: "https://food.example.org/guide#one",
                description: "<em>Lead</em>",
              },
              { title: "Duplicate", url: "https://food.example.org/guide#two" },
              { title: "Spoof", url: "https://example.org.evil.test/guide" },
              { title: "Insecure", url: "http://food.example.org/guide" },
              { title: "Private", url: "https://127.0.0.1/guide" },
            ],
          },
        })
      )
    );
    const result = await discoverSources(
      { mode: "discover", title: "Rice dish", slug: "rice-dish", kind: "dishes" },
      { key: "test", hosts: ["example.org"] },
      request
    );
    expect(result.sources).toEqual([
      { title: "Rice", url: "https://food.example.org/guide", snippet: "Lead" },
    ]);
    const [url, options] = request.mock.calls[0]!;
    expect(String(url)).toMatch(/^https:\/\/api\.search\.brave\.com\/res\/v1\/web\/search\?/);
    expect(options?.redirect).toBe("error");
  });
});
