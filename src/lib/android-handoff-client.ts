import { nativePort, nativeRequest, type AndroidNativeWindow } from "@/lib/android-native";
import { safeReturnPath } from "@/lib/auth-return";

function hex(bytes: Uint8Array) {
  return [...bytes].map((value) => value.toString(16).padStart(2, "0")).join("");
}

/** Verifier stays in the initiating document; only its hash goes to the browser. */
export async function signInThroughAndroidBrowser(next: string) {
  const port = nativePort(window as unknown as AndroidNativeWindow);
  if (!port) throw new Error("Update MenuMinute or sign in with email.");
  const verifier = hex(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = hex(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)))
  );
  const started = await fetch("/api/app/android/start", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ challenge }),
  });
  if (!started.ok) throw new Error("Could not start sign-in. Please retry or use email.");
  const code = await nativeRequest(port, "auth.open", { challenge }, 300_000);
  if (typeof code !== "string" || !/^[a-f0-9]{64}$/.test(code))
    throw new Error("Sign-in was not completed.");
  const response = await fetch("/api/auth/android-handoff", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code, verifier }),
  });
  if (!response.ok) throw new Error("Sign-in expired. Please retry or use email.");
  window.location.replace(safeReturnPath(next, "/open"));
}
