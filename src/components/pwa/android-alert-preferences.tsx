"use client";

import { useCallback, useEffect, useState } from "react";
import {
  activateAndroidPush,
  androidPushStatus,
  postAndroidPush,
  requestAndroidRegistration,
  resetAndroidPush,
  type AndroidPushStatus,
} from "@/lib/android-push-client";
import styles from "./pwa-device-panel.module.css";

type State = {
  enabled: boolean;
  outletId: string;
  canKitchen: boolean;
  subscription: { newOrders: boolean; kitchenUpdates: boolean } | null;
};

export function AndroidAlertPreferences({ online }: { online: boolean }) {
  const [native, setNative] = useState<AndroidPushStatus | null>(null);
  const [state, setState] = useState<State | null>(null);
  const [orders, setOrders] = useState(true);
  const [kitchen, setKitchen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("Checking native alerts…");

  const refresh = useCallback(async () => {
    try {
      const status = await androidPushStatus();
      setNative(status);
      if (!status?.configured) {
        setMessage("Native alerts are not configured in this Android build.");
        return;
      }
      if (!online) {
        setMessage("Reconnect to manage device alerts.");
        return;
      }
      const response = await fetch(
        "/api/android/push?installationId=" + encodeURIComponent(status.installationId),
        { cache: "no-store" }
      );
      if (!response.ok) throw new Error("Could not verify outlet access.");
      const remote = (await response.json()) as State;
      setState(remote);
      setOrders(remote.subscription?.newOrders ?? true);
      setKitchen(Boolean(remote.canKitchen && remote.subscription?.kitchenUpdates));
      setMessage(
        !remote.enabled
          ? "Native alerts are not enabled for this outlet yet."
          : remote.subscription && status.active && status.permission === "granted"
            ? "Device alerts are enabled. Always check the live queues."
            : "Choose your alerts, then enable notifications on this device."
      );
    } catch {
      setMessage("Could not check native alerts. Please refresh.");
    }
  }, [online]);

  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(), 0);
    const visible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", visible);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [refresh]);

  async function save(stop = false) {
    if (busy || !state || !native) return;
    setBusy(true);
    try {
      if (stop) {
        const result = await postAndroidPush(
          { action: "unsubscribe", installationId: native.installationId },
          state.outletId
        );
        if (result.active === false) await resetAndroidPush();
      } else {
        const registration = await requestAndroidRegistration(true);
        await postAndroidPush(
          { action: "subscribe", ...registration, newOrders: orders, kitchenUpdates: kitchen },
          state.outletId
        );
        await activateAndroidPush(registration.installationId);
      }
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save alerts.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {native?.configured && state && (
        <>
          <div className={styles.preferences}>
            <label className={styles.option}>
              <span>
                <strong>New orders</strong>
                <small>Generic restaurant order alerts</small>
              </span>
              <input
                type="checkbox"
                checked={orders}
                disabled={busy || !state.enabled}
                onChange={(e) => setOrders(e.target.checked)}
              />
            </label>
            <label className={styles.option}>
              <span>
                <strong>Kitchen activity</strong>
                <small>Updates for your authorized stations</small>
              </span>
              <input
                type="checkbox"
                checked={kitchen}
                disabled={busy || !state.enabled || !state.canKitchen}
                onChange={(e) => setKitchen(e.target.checked)}
              />
            </label>
          </div>
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.primary}
              disabled={busy || !online || !state.enabled || (!orders && !kitchen)}
              onClick={() => void save()}
            >
              {state.subscription ? "Save native alerts" : "Enable native alerts"}
            </button>
            {state.subscription && (
              <button
                type="button"
                className={styles.danger}
                disabled={busy || !online}
                onClick={() => void save(true)}
              >
                Stop outlet alerts
              </button>
            )}
            <button
              type="button"
              className={styles.secondary}
              disabled={busy}
              onClick={() => void refresh()}
            >
              Refresh native status
            </button>
          </div>
        </>
      )}
      <p role="status" aria-live="polite">
        {message}
      </p>
      <p className={styles.footnote}>
        Notifications contain no customer or financial details. Android may delay alerts; the live
        order and kitchen queues remain authoritative.
      </p>
    </>
  );
}
