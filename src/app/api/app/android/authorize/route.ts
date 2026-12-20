import { auth } from "@/lib/auth";
import { boundedBytes } from "@/lib/bounded-input";
import {
  allowAndroidHandoff,
  androidHandoffSameOrigin,
  handoffValue,
  issueAndroidGrant,
  validAndroidApproval,
} from "@/lib/android-handoff";

export const dynamic = "force-dynamic";

const headers = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "content-type": "text/html; charset=utf-8",
  "content-security-policy":
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
};

export async function POST(request: Request) {
  try {
    if (!androidHandoffSameOrigin(request.headers))
      return new Response("Invalid origin", { status: 403, headers });
    if (!(await allowAndroidHandoff(request.headers, "issue")))
      return new Response("Try again later", { status: 429, headers });
    if (!request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded"))
      return new Response("Invalid form", { status: 415, headers });
    const raw = await boundedBytes(request, 1024);
    const form = new URLSearchParams(raw.toString("utf8"));
    const challenge = form.get("challenge");
    if (!challenge || !handoffValue.safeParse(challenge).success)
      return new Response("Invalid sign-in request", { status: 400, headers });
    const session = await auth();
    if (!session || !session.user.emailVerified || session.user.twoFactorEnabled)
      return new Response("Sign in with email in the app.", { status: 401, headers });
    if (!validAndroidApproval(challenge, session.session.id, form.get("approval")))
      return new Response("Account changed. Restart sign-in from MenuMinute.", {
        status: 403,
        headers,
      });
    const code = await issueAndroidGrant(challenge, session.session.id);
    // Both values are validated hex. Only an explicit tap invokes the package-restricted app link.
    // The verifier is never sent to this browser.
    const intent =
      "intent://food.bababuilds.com/android/return?code=" +
      code +
      "&amp;challenge=" +
      challenge +
      "#Intent;scheme=https;package=com.bababuilds.menuminute;end";
    const link =
      "https://food.bababuilds.com/android/return#code=" + code + "&amp;challenge=" + challenge;
    return new Response(
      '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
        "<title>Return to MenuMinute</title><style>body{font:16px system-ui;max-width:420px;margin:48px auto;padding:24px}a{display:block;margin:20px 0;color:#c2410c}</style>" +
        "<h1>Account approved</h1><p>Return to the app promptly to finish signing in.</p>" +
        '<a href="' +
        intent +
        '">Open MenuMinute</a><a href="' +
        link +
        '">Open with verified app link</a>' +
        "<p>If the app does not open, return to MenuMinute and restart sign-in.</p></html>",
      { headers }
    );
  } catch {
    return new Response("Sign-in temporarily unavailable. Return to the app and retry.", {
      status: 503,
      headers,
    });
  }
}
