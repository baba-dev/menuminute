import { themeScript } from "@/components/menu-product/theme-script";
import { ThemeSync } from "@/components/menu-product/theme-control";
import type { Metadata, Viewport } from "next";
import {
  Bebas_Neue,
  Bricolage_Grotesque,
  DM_Sans,
  Kalam,
  Playfair_Display,
} from "next/font/google";
import "@/styles/globals.css";
import { Toaster } from "sonner";

import "@/styles/menu-product.css";
import "@/styles/public-dining.css";
import { PwaLifecycle } from "@/components/pwa/pwa-lifecycle";
import { AndroidBackHandler } from "@/components/pwa/android-back-handler";
import { AndroidReadinessMark } from "@/components/pwa/android-readiness-mark";
const displayFont = Bricolage_Grotesque({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-bricolage",
});
const bodyFont = DM_Sans({ subsets: ["latin"], display: "swap", variable: "--font-dm" });
const handwritingFont = Kalam({
  subsets: ["latin"],
  weight: ["300", "400", "700"],
  display: "swap",
  variable: "--font-kalam",
});

// The two print faces are only used inside QR Print Studio. Without `preload: false` every page,
// including a guest's menu on mobile data, preloaded them ahead of its own content.
const printSerif = Playfair_Display({
  subsets: ["latin"],
  display: "swap",
  preload: false,
  variable: "--font-print-playfair",
});
const printDisplay = Bebas_Neue({
  subsets: ["latin"],
  weight: "400",
  display: "swap",
  preload: false,
  variable: "--font-print-bebas",
});

export const metadata: Metadata = {
  metadataBase: new URL("https://food.bababuilds.com"),
  title: {
    default: "MenuMinute — Free QR Menus for Restaurants",
    template: "%s | MenuMinute",
  },
  description:
    "Create free digital menus with permanent QR codes, guest ordering, cashier POS and Kitchen Pro. Choose features and plans for your restaurant.",
  keywords: ["restaurant menu", "QR code menu", "digital menu", "online ordering"],
  applicationName: "MenuMinute",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [{ url: "/brand/icons/favicon.svg", type: "image/svg+xml" }],
    shortcut: "/brand/icons/favicon.svg",
    apple: [
      {
        url: "/brand/icons/pwa/apple-touch-icon-180.png",
        sizes: "180x180",
        type: "image/png",
      },
    ],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "MenuMinute",
  },
  authors: [{ name: "MenuMinute" }],
  creator: "MenuMinute",
  openGraph: {
    type: "website",
    locale: "en_IN",
    siteName: "MenuMinute",
    images: [
      {
        url: "/brand/social/og-light.webp",
        width: 1200,
        height: 630,
        alt: "MenuMinute by BabaBuilds",
      },
    ],
  },
  twitter: { card: "summary_large_image", images: ["/brand/social/og-light.webp"] },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  // Edge-to-edge: lets the Android TWA/installed PWA draw behind system bars; safe-area insets in
  // globals.css keep content clear of them. No effect in a normal browser tab (insets are 0).
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f97316" },
    { media: "(prefers-color-scheme: dark)", color: "#1c1917" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body
        className={`${displayFont.variable} ${bodyFont.variable} ${handwritingFont.variable} ${printSerif.variable} ${printDisplay.variable} font-sans antialiased`}
      >
        <ThemeSync />
        <AndroidBackHandler />
        <AndroidReadinessMark />
        {children}
        <PwaLifecycle />
        <Toaster richColors position="top-right" />
      </body>
    </html>
  );
}
