import {
  isAndroidWebView,
  nativePort,
  nativeRequest,
  type AndroidNativeWindow,
} from "@/lib/android-native";
import { resetAndroidPush } from "@/lib/android-push-client";
import {
  clearRememberedAccount,
  discardPendingLoginPreference,
} from "@/lib/remembered-account";
import { authNextKey } from "@/lib/auth-return";

function clearIdentityHints() {
  clearRememberedAccount();
  discardPendingLoginPreference();
  try {
    sessionStorage.removeItem(authNextKey);
  } catch {}
}

/** Only invoke after server-confirmed sign-out or a confirmed absent session. */
export async function finishAndroidSignOut(): Promise<boolean> {
  if (!isAndroidWebView()) return false;
  clearIdentityHints();
  try {
    sessionStorage.clear();
    localStorage.clear();
  } catch {}
  const port = nativePort(window as unknown as AndroidNativeWindow);
  if (port) {
    try {
      if ((await nativeRequest(port, "session.reset", {}, 3000)) === true) return true;
    } catch {
      // Older shell: discard local identity and navigate without RSC history.
    }
  }
  await resetAndroidPush();
  window.location.replace("/login");
  return true;
}

/** Server rendered an unauthenticated login form. Do not clear MFA or new OAuth cookies. */
export async function clearAndroidLoginHistory() {
  if (!isAndroidWebView()) return;
  clearIdentityHints();
  const port = nativePort(window as unknown as AndroidNativeWindow);
  if (port) {
    try {
      if ((await nativeRequest(port, "session.clearLocal", {}, 3000)) === true) return;
    } catch {}
  }
  await resetAndroidPush();
}
