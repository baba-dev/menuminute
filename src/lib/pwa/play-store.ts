/** Client-safe Google Play listing for the Android app (package `com.bababuilds.menuminute`). */
export const ANDROID_APP_ID = "com.bababuilds.menuminute";
export const PLAY_STORE_URL = `https://play.google.com/store/apps/details?id=${ANDROID_APP_ID}`;

/** Any Android browser (not the app's own WebView, which is already the app). UI hint only. */
export function isAndroidBrowser(userAgent: string): boolean {
  return /android/i.test(userAgent) && !userAgent.includes("MenuMinuteAndroidWebView/");
}
