import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { sessions, users } from "@/db/schema";
import {
  allowAndroidHandoff,
  androidHandoffSameOrigin,
  consumeAndroidGrant,
  handoffValue,
} from "@/lib/android-handoff";

export function androidHandoffPlugin() {
  return {
    id: "android-handoff",
    endpoints: {
      androidHandoff: createAuthEndpoint(
        "/android-handoff",
        {
          method: "POST",
          requireHeaders: true,
          body: z.object({ code: handoffValue, verifier: handoffValue }).strict(),
        },
        async (ctx) => {
          if (!androidHandoffSameOrigin(ctx.headers))
            throw new APIError("FORBIDDEN", { message: "Invalid sign-in origin" });
          if (!(await allowAndroidHandoff(ctx.headers, "redeem")))
            throw new APIError("TOO_MANY_REQUESTS", { message: "Try again later" });
          const sessionId = await consumeAndroidGrant(ctx.body.code, ctx.body.verifier);
          if (!sessionId) throw new APIError("UNAUTHORIZED", { message: "Sign-in expired" });
          const [row] = await getDb()
            .select({
              token: sessions.token,
              mfa: users.twoFactorEnabled,
            })
            .from(sessions)
            .innerJoin(users, eq(sessions.userId, users.id))
            .where(eq(sessions.id, sessionId))
            .limit(1);
          const source =
            row && !row.mfa ? await ctx.context.internalAdapter.findSession(row.token) : null;
          // A revoked source or an MFA-protected account must never mint a new session here.
          if (
            !source ||
            source.session.expiresAt <= new Date() ||
            ("twoFactorEnabled" in source.user && source.user.twoFactorEnabled)
          )
            throw new APIError("UNAUTHORIZED", { message: "Sign in with email and authenticator" });
          const session = await ctx.context.internalAdapter.createSession(source.user.id);
          if (!session)
            throw new APIError("INTERNAL_SERVER_ERROR", { message: "Could not create session" });
          // Better Auth issues its ordinary HttpOnly session cookie in this WebView.
          // No Google access token, browser cookie, or raw session token crosses the native bridge.
          await setSessionCookie(ctx, { session, user: source.user });
          ctx.setHeader("Cache-Control", "no-store");
          return ctx.json({ ok: true });
        }
      ),
    },
  };
}
