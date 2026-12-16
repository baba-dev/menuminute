"use client";

import { useEffect } from "react";
import { isInstalledAppClient } from "@/lib/pwa/installed";

/**
 * `/app` used to be the installed app's start URL. Installs made before the manifest moved to
 * `/open` still launch here until the browser refreshes the manifest; send them straight into the
 * merchant workspace instead of showing marketing copy. Browsers in a normal tab see the guide.
 */
export function InstalledAppRedirect() {
  useEffect(() => {
    if (isInstalledAppClient()) window.location.replace("/open");
  }, []);
  return null;
}
