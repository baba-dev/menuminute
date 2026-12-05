import { nativePort, nativeRequest, type AndroidNativeWindow } from "@/lib/android-native";

type NativeRegistration = { installationId: string; registrationToken: string };
export type AndroidPushStatus = {
  installationId: string;
  configured: boolean;
  active: boolean;
  permission: "granted" | "denied";
};

function port() {
  return typeof window === "undefined"
    ? undefined
    : nativePort(window as unknown as AndroidNativeWindow);
}

export async function androidPushStatus(): Promise<AndroidPushStatus | null> {
  const bridge = port();
  if (!bridge) return null;
  try {
    const raw = (await nativeRequest(bridge, "push.status", {}, 3000)) as AndroidPushStatus;
    return raw && /^[a-f0-9]{32}$/.test(raw.installationId) ? raw : null;
  } catch {
    return null;
  }
}

export async function requestAndroidRegistration(
  interactive: boolean
): Promise<NativeRegistration> {
  const bridge = port();
  if (!bridge) throw new Error("Native alerts are not available.");
  const raw = (await nativeRequest(
    bridge,
    interactive ? "push.register" : "push.refresh",
    {},
    60_000
  )) as NativeRegistration;
  if (
    !raw ||
    !/^[a-f0-9]{32}$/.test(raw.installationId) ||
    typeof raw.registrationToken !== "string"
  )
    throw new Error("Invalid device registration.");
  return raw;
}

export async function activateAndroidPush(installationId: string) {
  const bridge = port();
  if (!bridge || (await nativeRequest(bridge, "push.activate", { installationId }, 3000)) !== true)
    throw new Error("Could not activate local alerts.");
}

export async function resetAndroidPush() {
  const bridge = port();
  if (bridge) await nativeRequest(bridge, "push.reset", {}, 3000).catch(() => undefined);
}

export async function postAndroidPush(input: Record<string, string | boolean>, outletId?: string) {
  const response = await fetch("/api/android/push", {
    method: "POST",
    credentials: "same-origin",
    headers: {
      "content-type": "application/json",
      ...(outletId ? { "x-outlet-id": outletId } : {}),
    },
    body: JSON.stringify(input),
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Could not save native device alerts. Try again.");
  return response.json() as Promise<{ ok?: boolean; active?: boolean }>;
}
