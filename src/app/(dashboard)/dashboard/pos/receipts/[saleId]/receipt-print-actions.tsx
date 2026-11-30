"use client";

import { type MouseEvent, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { isAndroidWebView } from "@/lib/android-native";
import { isAndroidInstalledClient, printThermalBle } from "@/lib/pos/thermal-ble";
import {
  nativePrintIsExpired,
  prepareNativePrint,
  type PreparedNativePrint,
} from "@/lib/pos/native-print";
import type { ThermalPaper, ThermalReceipt } from "@/lib/pos/thermal-receipt";

function subscribeInstalledApp(onChange: () => void) {
  const standalone = window.matchMedia("(display-mode: standalone)");
  const fullscreen = window.matchMedia("(display-mode: fullscreen)");
  standalone.addEventListener?.("change", onChange);
  fullscreen.addEventListener?.("change", onChange);
  window.addEventListener("appinstalled", onChange);
  return () => {
    standalone.removeEventListener?.("change", onChange);
    fullscreen.removeEventListener?.("change", onChange);
    window.removeEventListener("appinstalled", onChange);
  };
}

function getInstalledEnvironment(): "ble" | "browser" | "native" {
  if (isAndroidWebView()) return "native";
  return isAndroidInstalledClient() ? "ble" : "browser";
}

function getServerEnvironment(): "checking" {
  return "checking";
}

export function ReceiptPrintActions({
  auto,
  paper,
  receipt,
  saleId,
  nativePrint,
}: {
  auto: boolean;
  paper: ThermalPaper;
  receipt: ThermalReceipt;
  saleId: string;
  /** The MenuMinute Android app has been used on this device (server-read marker, UI only). */
  nativePrint: boolean;
}) {
  const triggered = useRef(false);
  const environment = useSyncExternalStore(
    subscribeInstalledApp,
    getInstalledEnvironment,
    getServerEnvironment
  );
  const [printing, setPrinting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [preparedNative, setPreparedNative] = useState<
    (PreparedNativePrint & { saleId: string; paper: ThermalPaper }) | null
  >(null);
  const readyNative =
    preparedNative?.saleId === saleId && preparedNative.paper === paper ? preparedNative : null;

  useEffect(() => {
    if (!auto || triggered.current || environment !== "browser") return;
    triggered.current = true;
    const id = window.setTimeout(() => window.print(), 300);
    return () => window.clearTimeout(id);
  }, [auto, environment]);

  async function prepareNative() {
    if (printing) return;
    setPrinting(true);
    setPreparedNative(null);
    setMessage(null);
    try {
      const prepared = await prepareNativePrint(saleId, paper, window.location.href);
      setPreparedNative({ ...prepared, saleId, paper });
      setMessage("Receipt ready for two minutes. Tap Open printer to choose your device.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not prepare printing.");
    } finally {
      setPrinting(false);
    }
  }

  // This callback runs synchronously on a fresh link click, with no awaited network work.
  function openNative(event: MouseEvent<HTMLAnchorElement>) {
    if (!readyNative || nativePrintIsExpired(readyNative)) {
      event.preventDefault();
      setPreparedNative(null);
      setMessage("This print request expired. Tap Prepare receipt again.");
      return;
    }
    setMessage("Opening the MenuMinute printer screen…");
  }

  async function printBluetooth() {
    if (printing) return;
    setPrinting(true);
    setMessage(null);
    try {
      await printThermalBle(receipt, paper);
      setMessage("Receipt data sent to the printer. Confirm it printed before closing.");
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Bluetooth receipt printing failed. Use system print."
      );
    } finally {
      setPrinting(false);
    }
  }

  const status =
    message ??
    (auto && environment === "ble"
      ? "Tap Print thermal receipt to choose a Bluetooth LE printer."
      : null);

  return (
    <div className="receipt-print-actions">
      {(environment === "ble" || environment === "native") && nativePrint && (
        <>
          <button
            type="button"
            onClick={() => void prepareNative()}
            disabled={printing}
            className="receipt-print-button"
          >
            {printing ? "Preparing receipt…" : "Prepare thermal receipt (Bluetooth / USB)"}
          </button>
          {readyNative && (
            <a href={readyNative.intentUrl} onClick={openNative} className="receipt-print-button">
              Open printer (Bluetooth / USB)
            </a>
          )}
        </>
      )}
      {environment === "native" && (
        <p>
          Bluetooth LE printing is not available in this Android release. Use a paired Bluetooth
          Classic or USB printer.
        </p>
      )}
      {environment === "ble" && (
        <button
          type="button"
          onClick={() => void printBluetooth()}
          disabled={printing}
          className="receipt-print-button"
        >
          {printing ? "Sending receipt…" : "Print thermal receipt (BLE)"}
        </button>
      )}
      <button type="button" onClick={() => window.print()} className="receipt-print-button">
        Print / save PDF
      </button>
      {status && <p role="status">{status}</p>}
    </div>
  );
}
