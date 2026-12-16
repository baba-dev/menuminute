import type { MetadataRoute } from "next";
import { ANDROID_APP_ID, PLAY_STORE_URL } from "@/lib/pwa/play-store";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "MenuMinute — Restaurant Menus & Ordering",
    short_name: "MenuMinute",
    description:
      "Create, publish and browse restaurant menus with permanent QR codes and live ordering.",
    start_url: "/open",
    scope: "/",
    display: "standalone",
    background_color: "#fafaf9",
    theme_color: "#f97316",
    orientation: "any",
    // Android prefers the Play app over installing the PWA (Chrome defers to the related app).
    // Desktop and iOS are unaffected and keep the PWA install path.
    related_applications: [{ platform: "play", id: ANDROID_APP_ID, url: PLAY_STORE_URL }],
    prefer_related_applications: true,
    categories: ["business", "food", "productivity"],
    icons: [
      {
        src: "/brand/icons/pwa/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/brand/icons/pwa/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/brand/icons/pwa/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
