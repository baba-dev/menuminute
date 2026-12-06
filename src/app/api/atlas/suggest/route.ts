import { NextResponse } from "next/server";
import { cleanFoodQuery, foodPath } from "@/modules/food-encyclopedia/contracts";
import { listPublishedFood } from "@/modules/food-encyclopedia/editorial-service";
import { admitAtlasRequest } from "@/modules/food-encyclopedia/admission";

export async function GET(request: Request) {
  const headers = { "cache-control": "no-store" };
  const query = cleanFoodQuery(new URL(request.url).searchParams.get("q"));
  if (query.length < 2) return NextResponse.json({ suggestions: [] }, { headers });
  if (!(await admitAtlasRequest(request, "suggest")))
    return NextResponse.json({ suggestions: [] }, { status: 429, headers });
  const entries = await listPublishedFood(undefined, query, 6);
  return NextResponse.json(
    {
      suggestions: entries.map((entry) => ({
        title: entry.title,
        kind: entry.kind,
        path: foodPath(entry),
      })),
    },
    { headers }
  );
}
