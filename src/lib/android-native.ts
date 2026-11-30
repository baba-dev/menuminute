/** Origin-restricted WebView transport. The marker is for UI, never authorization. */
export interface AndroidNativePort {
  postMessage(message: string): void;
  onmessage: ((event: { data: string }) => void) | null;
}

export interface AndroidNativeWindow {
  MenuMinuteNative?: AndroidNativePort;
}

export const ANDROID_WEBVIEW_MARKER = "MenuMinuteAndroidWebView/1";

export function isAndroidWebView() {
  return typeof navigator !== "undefined" && navigator.userAgent.includes(ANDROID_WEBVIEW_MARKER);
}

export function nativePort(w: AndroidNativeWindow): AndroidNativePort | undefined {
  return typeof w.MenuMinuteNative?.postMessage === "function" ? w.MenuMinuteNative : undefined;
}

type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};
const listeners = new WeakMap<AndroidNativePort, Map<string, Pending>>();

export function nativeRequest(
  port: AndroidNativePort,
  action: string,
  payload: Record<string, string> = {},
  timeoutMs = 180_000
): Promise<unknown> {
  let requests = listeners.get(port);
  if (!requests) {
    requests = new Map();
    listeners.set(port, requests);
    const pending = requests;
    port.onmessage = (event) => {
      try {
        const response = JSON.parse(event.data) as {
          id?: string;
          value?: unknown;
          error?: string;
        };
        const request = response.id ? pending.get(response.id) : undefined;
        if (!request || !response.id) return;
        pending.delete(response.id);
        clearTimeout(request.timer);
        if (response.error) request.reject(new Error(response.error));
        else request.resolve(response.value);
      } catch {
        // Ignore invalid messages; timeout releases the caller.
      }
    };
  }
  const pending = requests;
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error("The Android request timed out. Please retry."));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    try {
      port.postMessage(JSON.stringify({ ...payload, action, id }));
    } catch {
      clearTimeout(timer);
      pending.delete(id);
      reject(new Error("Android integration is unavailable."));
    }
  });
}
