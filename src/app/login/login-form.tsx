"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { ArrowRight, ShieldCheck, UserRound, UserRoundPlus, X } from "lucide-react";
import {
  clearRememberedAccount,
  completePendingLoginPreference,
  discardPendingLoginPreference,
  readRememberedAccount,
  rememberedAccountServerSnapshot,
  stageLoginPreference,
  subscribeRememberedAccount,
} from "@/lib/remembered-account";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { authClient } from "@/lib/auth-client";
import { isAndroidWebView } from "@/lib/android-native";
import { signInThroughAndroidBrowser } from "@/lib/android-handoff-client";
import { clearAndroidLoginHistory } from "@/lib/android-session-client";
import { AuthShell } from "@/components/auth/auth-shell";
import { authNextKey, safeReturnPath } from "@/lib/auth-return";
import { TERMS_VERSION } from "@/content/legal";
const schema = z.object({
  email: z.email("Enter a valid email address."),
  password: z.string().min(1, "Password is required."),
});
type Values = z.infer<typeof schema>;
export function LoginForm({
  googleEnabled = false,
  sharedAndroid = false,
}: {
  googleEnabled?: boolean;
  sharedAndroid?: boolean;
}) {
  const router = useRouter(),
    params = useSearchParams();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [rememberMe, setRememberMe] = useState(!sharedAndroid);
  const [googleBusy, setGoogleBusy] = useState(false);
  const rememberedEmail = useSyncExternalStore(
    subscribeRememberedAccount,
    readRememberedAccount,
    rememberedAccountServerSnapshot
  );
  const {
    register,
    handleSubmit,
    getValues,
    setValue,
    setFocus,
    formState: { errors },
  } = useForm<Values>({ resolver: zodResolver(schema), shouldFocusError: true });
  const next = safeReturnPath(params.get("next"), "");
  useEffect(() => {
    // This form is rendered only when the server found no authenticated session.
    void clearAndroidLoginHistory();
  }, []);
  useEffect(() => {
    if (!sharedAndroid && rememberedEmail && !getValues("email"))
      setValue("email", rememberedEmail);
  }, [rememberedEmail, getValues, setValue, sharedAndroid]);
  return (
    <AuthShell
      eyebrow="SIGN IN / WELCOME BACK"
      title="Good to have you back."
      description="Pick up where you left off. Your restaurant stays yours, across every device."
    >
      <div className="mm-auth-entry" aria-label="Choose how to access MenuMinute">
        {googleEnabled && (
          <button
            type="button"
            className="mm-auth-google"
            disabled={busy || googleBusy}
            onClick={async () => {
              if (googleBusy) return;
              setGoogleBusy(true);
              setError("");
              try {
                if (isAndroidWebView()) {
                  await signInThroughAndroidBrowser(next);
                  return;
                }
                const result = await authClient.signIn.social({
                  provider: "google",
                  // One seamless flow: unknown Google accounts are registered, with the
                  // disclosed current terms recorded server-side, then routed via /login
                  // (outlets -> dashboard overview, none -> onboarding).
                  requestSignUp: true,
                  callbackURL: "/login" + (next ? "?next=" + encodeURIComponent(next) : ""),
                  errorCallbackURL: "/login" + (next ? "?next=" + encodeURIComponent(next) : ""),
                  additionalData: { acceptTerms: true, termsVersion: TERMS_VERSION },
                });
                if (result.error)
                  setError("Google sign-in did not finish. Please retry or sign in with email.");
              } catch {
                setError("Unable to connect to Google. Check your connection and try again.");
              } finally {
                setGoogleBusy(false);
              }
            }}
          >
            <span aria-hidden="true" className="mm-auth-google-g">
              G
            </span>
            {googleBusy ? "Connecting to Google…" : "Continue with Google"}
          </button>
        )}
        {googleEnabled && (
          <p className="mm-auth-entry-help">
            New here? Continuing with Google creates your account and means you agree to the{" "}
            <Link href="/terms" target="_blank" rel="noopener noreferrer">
              Terms of Service
            </Link>{" "}
            and acknowledge the{" "}
            <Link href="/privacy" target="_blank" rel="noopener noreferrer">
              Privacy Policy
            </Link>
            .
          </p>
        )}
        <Link
          className="mm-auth-create-account"
          href={next ? "/register?next=" + encodeURIComponent(next) : "/register"}
        >
          <UserRoundPlus size={18} aria-hidden="true" />
          <span>Create a free account</span>
          <ArrowRight size={18} aria-hidden="true" />
        </Link>
        <p className="mm-auth-entry-help">New restaurant? Start free — no payment card needed.</p>
      </div>
      <div className="mm-auth-email-divider">
        <span>Or sign in with email</span>
      </div>
      <form
        className="mm-auth-form"
        aria-busy={busy}
        noValidate
        onSubmit={handleSubmit(async (values) => {
          if (googleBusy) return;
          setBusy(true);
          setError("");
          try {
            try {
              sessionStorage.setItem(authNextKey, next);
            } catch {}
            stageLoginPreference(values.email, rememberMe);
            const result = await authClient.signIn.email({ ...values, rememberMe });
            if (result.error) {
              discardPendingLoginPreference();
              if (result.error.code === "EMAIL_NOT_VERIFIED") {
                router.push(
                  "/verify-email?email=" +
                    encodeURIComponent(values.email) +
                    (next ? "&next=" + encodeURIComponent(next) : "")
                );
                return;
              }
              setError(
                result.error.status === 429
                  ? "Too many attempts. Please try again later."
                  : result.error.status >= 500
                    ? "Sign-in is temporarily unavailable. Your session has not been intentionally cleared."
                    : "We could not sign you in. Check your email and password."
              );
              return;
            }
            if (
              result.data &&
              "twoFactorRedirect" in result.data &&
              result.data.twoFactorRedirect
            ) {
              router.push("/two-factor");
              return;
            }
            completePendingLoginPreference();
            let destination = next;
            if (!destination) {
              const res = await fetch("/api/context", { cache: "no-store" });
              if (res.ok) {
                const current = await res.json();
                destination = current.hasOutlets ? "/dashboard" : "/start";
              }
            }
            router.replace(destination || "/dashboard");
            router.refresh();
          } catch {
            discardPendingLoginPreference();
            setError(
              "Unable to connect. Check your connection and retry. Your entries are still here."
            );
          } finally {
            setBusy(false);
          }
        })}
      >
        {params.has("verified") && (
          <p role="status" className="mm-auth-message">
            Email verified. Sign in to continue your setup.
          </p>
        )}
        {params.has("reset") && (
          <p role="status" className="mm-auth-message">
            Password updated. Sign in with your new password.
          </p>
        )}
        {params.has("error") && (
          <p className="mm-auth-message mm-auth-message--error" role="alert">
            {params.get("error") === "mfa_requires_password"
              ? "This account is protected by an authenticator. Sign in with your email, password and verification code."
              : params.get("error") === "account_not_linked"
                ? "That Google account is not connected yet. Sign in with your password, then link Google in Account Security."
                : params.get("error") === "signup_disabled" ||
                    params.get("error") === "terms_required"
                  ? "We could not create your account with Google. Please retry, or choose Create a free account to register with email."
                  : "Google sign-in could not be completed. If your account is not yet linked, sign in with your password first."}
          </p>
        )}
        {error && (
          <p role="alert" className="mm-auth-message mm-auth-message--error" tabIndex={-1}>
            {error}
          </p>
        )}
        {rememberedEmail && !sharedAndroid && (
          <div className="mm-auth-remembered" role="status">
            <span className="mm-auth-remembered-icon" aria-hidden="true">
              <UserRound size={19} />
            </span>
            <span className="mm-auth-remembered-copy">
              <strong>Welcome back</strong>
              <small>{rememberedEmail}</small>
            </span>
            <button
              className="mm-auth-remembered-clear"
              type="button"
              aria-label="Use another account"
              title="Use another account"
              disabled={busy}
              onClick={() => {
                clearRememberedAccount();
                setValue("email", "");
                setValue("password", "");
                setFocus("email");
              }}
            >
              <X size={17} aria-hidden="true" />
            </button>
          </div>
        )}
        <label className="mm-auth-field" htmlFor="email">
          <span id="login-email-label">Email address</span>
          <input
            id="email"
            aria-labelledby="login-email-label"
            type="email"
            autoComplete="email"
            placeholder="you@restaurant.com"
            aria-invalid={!!errors.email}
            aria-describedby={errors.email ? "login-email-error" : undefined}
            {...register("email")}
          />
          {errors.email && (
            <small role="alert" id="login-email-error">
              {errors.email.message}
            </small>
          )}
        </label>
        <label className="mm-auth-field" htmlFor="password">
          <span id="login-password-label">Password</span>
          <input
            id="password"
            aria-labelledby="login-password-label"
            type="password"
            autoComplete="current-password"
            placeholder="Your password"
            aria-invalid={!!errors.password}
            aria-describedby={errors.password ? "login-password-error" : undefined}
            {...register("password")}
          />
          {errors.password && (
            <small role="alert" id="login-password-error">
              {errors.password.message}
            </small>
          )}
        </label>
        <div className="mm-auth-login-options">
          <label className="mm-auth-remember-label" htmlFor="remember-me">
            <input
              id="remember-me"
              type="checkbox"
              checked={rememberMe}
              disabled={busy}
              onChange={(event) => setRememberMe(event.target.checked)}
            />
            <span>Remember me</span>
          </label>
          <Link href="/forgot-password">Forgot your password?</Link>
        </div>
        <p className="mm-auth-remember-caption">
          <ShieldCheck size={15} aria-hidden="true" />
          {rememberMe
            ? "Stay signed in for up to 30 days on this browser."
            : "Sign in for this browser session only."}
        </p>
        <button className="mm-auth-submit" disabled={busy}>
          {busy ? "Signing in…" : "Sign in"}
          {!busy && <ArrowRight size={18} aria-hidden="true" />}
        </button>
      </form>
    </AuthShell>
  );
}
