"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { isInstalledAppClient } from "@/lib/pwa/installed";
import { isAndroidBrowser, PLAY_STORE_URL } from "@/lib/pwa/play-store";
import styles from "./app-promo-popup.module.css";

export const APP_PROMO_DISMISSED_AT = "menuminute:app-promo-dismissed-at";
const INSTALL_DISMISSED_AT = "menuminute:pwa-install-dismissed-at";
const SNOOZE_MS = 30 * 24 * 60 * 60 * 1000;
/** "A good wait": the visitor has had time to read the page before we speak. */
export const APP_PROMO_DELAY_MS = 25_000;
export const APP_PROMO_SCROLL_RATIO = 0.6;

function recentlyDismissed() {
  try {
    return [APP_PROMO_DISMISSED_AT, INSTALL_DISMISSED_AT].some((key) => {
      const at = Number(localStorage.getItem(key));
      return Number.isFinite(at) && at > 0 && Date.now() - at < SNOOZE_MS;
    });
  } catch {
    return false;
  }
}

const BENEFITS = [
  {
    title: "Orders, live",
    copy: "Watch new orders land and move them through the kitchen in a tap.",
    icon: "M4 6h16M4 12h10M4 18h7",
  },
  {
    title: "Menu edits in seconds",
    copy: "Fix a price, mark a dish sold out or snap a photo to import a menu.",
    icon: "M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z",
  },
  {
    title: "Receipts on the spot",
    copy: "Pair a Bluetooth or USB printer and hand over the bill.",
    icon: "M6 9V3h12v6M6 18H4v-7h16v7h-2M6 14h12v7H6z",
  },
] as const;

export function AppPromoPopup() {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [android, setAndroid] = useState(false);

  useEffect(() => {
    if (isInstalledAppClient() || recentlyDismissed()) return;

    let shown = false;
    let timer: number | undefined;
    const show = () => {
      if (shown) return;
      // Never stack on the install card or another dialog.
      if (document.querySelector("dialog[open], #pwa-install-title")) return;
      shown = true;
      cleanup();
      setAndroid(isAndroidBrowser(navigator.userAgent));
      setOpen(true);
    };
    const onScroll = () => {
      const scrollable = document.documentElement.scrollHeight - window.innerHeight;
      if (scrollable > 0 && window.scrollY / scrollable >= APP_PROMO_SCROLL_RATIO) show();
    };
    function cleanup() {
      if (timer) window.clearTimeout(timer);
      window.removeEventListener("scroll", onScroll);
    }

    timer = window.setTimeout(show, APP_PROMO_DELAY_MS);
    window.addEventListener("scroll", onScroll, { passive: true });
    return cleanup;
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog || dialog.open) return;
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  }, [open]);

  const dismiss = useCallback(() => {
    try {
      const now = String(Date.now());
      localStorage.setItem(APP_PROMO_DISMISSED_AT, now);
      localStorage.setItem(INSTALL_DISMISSED_AT, now);
    } catch {
      // Dismissal is best effort when storage is unavailable.
    }
    dialogRef.current?.close();
    setOpen(false);
  }, []);

  if (!open) return null;

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-labelledby="app-promo-title"
      aria-describedby="app-promo-copy"
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) dismiss();
      }}
      data-testid="app-promo"
    >
      <div className={styles.card}>
        <button type="button" className={styles.close} onClick={dismiss} aria-label="Close">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <path
              d="M6 6l12 12M18 6L6 18"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              fill="none"
            />
          </svg>
        </button>

        <div className={styles.stage} aria-hidden="true">
          <span className={`${styles.orb} ${styles.orbOne}`} />
          <span className={`${styles.orb} ${styles.orbTwo}`} />
          <div className={styles.phone}>
            <div className={styles.notch} />
            <div className={styles.screen}>
              <div className={styles.screenHead}>
                <span className={styles.dot} /> Kitchen · live
              </div>
              <div className={`${styles.ticket} ${styles.ticketA}`}>
                <b>Table 4</b>
                <span>2 × Paneer tikka</span>
              </div>
              <div className={`${styles.ticket} ${styles.ticketB}`}>
                <b>Pickup #31</b>
                <span>1 × Masala dosa</span>
              </div>
              <div className={`${styles.ticket} ${styles.ticketC}`}>
                <b>Table 9</b>
                <span>3 × Filter coffee</span>
              </div>
            </div>
          </div>
          <span className={`${styles.chip} ${styles.chipOne}`}>New order</span>
          <span className={`${styles.chip} ${styles.chipTwo}`}>Sold out ✓</span>
        </div>

        <div className={styles.body}>
          <p className={styles.eyebrow}>MenuMinute for Android</p>
          <h2 id="app-promo-title" className={styles.title}>
            Your whole restaurant, in your pocket.
          </h2>
          <p id="app-promo-copy" className={styles.copy}>
            Service doesn&apos;t wait for a laptop. Run the floor, the kitchen and the menu from the
            phone you already carry.
          </p>

          <ul className={styles.benefits}>
            {BENEFITS.map((benefit) => (
              <li key={benefit.title}>
                <span className={styles.icon} aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="18" height="18">
                    <path
                      d={benefit.icon}
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      fill="none"
                    />
                  </svg>
                </span>
                <span>
                  <strong>{benefit.title}</strong>
                  <span className={styles.benefitCopy}>{benefit.copy}</span>
                </span>
              </li>
            ))}
          </ul>

          <div className={styles.actions}>
            {android ? (
              <a className={styles.primary} href={PLAY_STORE_URL} onClick={dismiss}>
                Get it on Google Play
              </a>
            ) : (
              <Link className={styles.primary} href="/app" onClick={dismiss}>
                See how to get the app
              </Link>
            )}
            <button type="button" className={styles.secondary} onClick={dismiss}>
              Maybe later
            </button>
          </div>
          <p className={styles.note}>
            Guests never need it — they still just scan and order.{" "}
            {android ? (
              <Link href="/app" onClick={dismiss}>
                Learn more
              </Link>
            ) : null}
          </p>
        </div>
      </div>
    </dialog>
  );
}
