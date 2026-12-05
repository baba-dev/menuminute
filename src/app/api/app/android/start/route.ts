import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { boundedBytes } from "@/lib/bounded-input";
import { env } from "@/lib/config/env";
import {
  allowAndroidHandoff,
  androidAttemptCookie,
  androidAttemptSeconds,
  androidHandoffSameOrigin,
  handoffValue,
  startAndroidHandoff,
} from "@/lib/android-handoff";

const headers = { "cache-control": "private, no-store", vary: "Cookie" };

export async function POST(request: Request) {
  try {
    if (!androidHandoffSameOrigin(request.headers))
      return NextResponse.json({ message: "Invalid origin" }, { status: 403, headers });
    if (!(await allowAndroidHandoff(request.headers, "start")))
      return NextResponse.json({ message: "Try again later" }, { status: 429, headers });
    if (!request.headers.get("content-type")?.startsWith("application/json"))
      return NextResponse.json({ message: "JSON required" }, { status: 415, headers });
    if (await auth())
      return NextResponse.json({ message: "Sign out first" }, { status: 409, headers });
    const body: unknown = JSON.parse((await boundedBytes(request, 1024)).toString("utf8"));
    const challenge = handoffValue.safeParse(
      body && typeof body === "object" && "challenge" in body ? body.challenge : null
    );
    if (!challenge.success)
      return NextResponse.json({ message: "Invalid sign-in request" }, { status: 400, headers });
    const nonce = await startAndroidHandoff(challenge.data);
    const response = NextResponse.json({ ok: true }, { headers });
    response.cookies.set(androidAttemptCookie, nonce, {
      httpOnly: true,
      secure: new URL(env.APP_URL).protocol === "https:",
      sameSite: "strict",
      path: "/api/auth/android-handoff",
      maxAge: androidAttemptSeconds,
    });
    return response;
  } catch {
    return NextResponse.json({ message: "Sign-in unavailable" }, { status: 503, headers });
  }
}
