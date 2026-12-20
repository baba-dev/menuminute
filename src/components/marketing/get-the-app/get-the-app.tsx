import Image from "next/image";
import Link from "next/link";
import { Bluetooth, ChefHat, PencilLine } from "lucide-react";
import { PLAY_STORE_URL } from "@/lib/pwa/play-store";
import "./get-the-app.css";

const PERKS = [
  {
    Icon: ChefHat,
    title: "Orders as they land",
    copy: "Move each one through the kitchen in a tap.",
  },
  {
    Icon: PencilLine,
    title: "Menu edits in seconds",
    copy: "Change a price or mark a dish sold out mid-service.",
  },
  {
    Icon: Bluetooth,
    title: "Receipts on the spot",
    copy: "Android pairs with Bluetooth and USB printers.",
  },
] as const;

function PlayMark() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
      <path
        d="M5 3.4v17.2c0 .5.5.8.9.5l14-8.6c.4-.3.4-.8 0-1.1L5.9 2.9c-.4-.3-.9 0-.9.5z"
        fill="currentColor"
      />
    </svg>
  );
}

/** Marketing section: install paths for the owner's phone. Guests never need an app. */
export function GetTheApp({ playQrDataUrl }: { playQrDataUrl: string }) {
  return (
    <section className="gta" aria-labelledby="gta-title" data-testid="get-the-app">
      <div className="gta-container">
        <div className="gta-stage">
          <div className="gta-copy">
            <h2 id="gta-title">Run service from your pocket.</h2>
            <p className="gta-lead">
              Take orders, update the menu and check the kitchen from the phone you already carry.
              Install the Android app, or add MenuMinute to any device as a web app.
            </p>

            <ul className="gta-perks">
              {PERKS.map(({ Icon, title, copy }) => (
                <li key={title}>
                  <span className="gta-perk-icon" aria-hidden="true">
                    <Icon size={18} />
                  </span>
                  <span>
                    <strong>{title}</strong>
                    <span className="gta-perk-copy">{copy}</span>
                  </span>
                </li>
              ))}
            </ul>

            <div className="gta-actions">
              <a className="gta-play" href={PLAY_STORE_URL} rel="noopener">
                <PlayMark />
                <span>
                  <small>Get it on</small>
                  Google Play
                </span>
              </a>
              <Link className="gta-pwa" href="/app#web-app">
                Install the web app
              </Link>
            </div>
            <p className="gta-note">
              The web app works on iPhone, iPad, Mac, Windows and Linux. Guests never need either;
              they just scan and order.
            </p>
          </div>

          <div className="gta-visual">
            <div className="gta-phone" aria-hidden="true">
              <div className="gta-phone-bar" />
              <div className="gta-phone-head">
                <span className="gta-live" /> Kitchen
              </div>
              <div className="gta-ticket gta-ticket-a">
                <b>Table 4</b>
                <span>2 × Paneer tikka</span>
              </div>
              <div className="gta-ticket gta-ticket-b">
                <b>Pickup 31</b>
                <span>1 × Masala dosa</span>
              </div>
              <div className="gta-ticket gta-ticket-c">
                <b>Table 9</b>
                <span>3 × Filter coffee</span>
              </div>
            </div>

            <figure className="gta-qr">
              <Image
                src={playQrDataUrl}
                alt="QR code that opens the MenuMinute listing on Google Play"
                width={112}
                height={112}
                unoptimized
              />
              <figcaption>Scan to open Google Play</figcaption>
            </figure>
          </div>
        </div>
      </div>
    </section>
  );
}
