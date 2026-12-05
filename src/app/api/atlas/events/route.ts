import { NextResponse } from "next/server";
import { z } from "zod";
import { boundedJson } from "@/lib/bounded-input";
import { foodKinds } from "@/modules/food-encyclopedia/contracts";
import { countAtlasEvent, atlasAnalyticsEnabled } from "@/modules/food-encyclopedia/analytics";
import { admitAtlasRequest } from "@/modules/food-encyclopedia/admission";

const event = z
  .object({
    event: z.enum(["article_view", "signup_click"]),
    kind: z.enum(foodKinds),
    slug: z
      .string()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
      .max(90),
  })
  .strict();

export async function POST(request: Request) {
  const headers = { "cache-control": "no-store" };
  if (!atlasAnalyticsEnabled()) return new NextResponse(null, { status: 204, headers });
  if (!(await admitAtlasRequest(request, "event")))
    return new NextResponse(null, { status: 429, headers });
  try {
    const parsed = event.parse(await boundedJson(request));
    await countAtlasEvent(parsed.event, parsed.kind, parsed.slug);
    return new NextResponse(null, { status: 204, headers });
  } catch {
    return new NextResponse(null, { status: 400, headers });
  }
}
