# Native receipt printing (PR B)

Status: source implementation; final CI and physical device tests pending. Do not advertise compatibility until model-specific results are recorded.

## One receipt authority

The existing receipt page mints a 120-second grant scoped to user, session, organization, outlet, sale and 58/80 mm paper. The native screen receives only that grant and redeems it **after** the operator selects a printer and taps Print. The fixed HTTPS endpoint rechecks live session/membership and fiscal document eligibility, then returns the existing server ESC/POS encoding. Redirects, wrong content types and responses over 256 KiB fail closed. No native price or tax calculations.

## Native printer selector

- Explicit selection for every job; no arbitrary first-device or cross-account remembered selection. Device & App settings opens the same native screen for non-customer test pages.
- Paired Classic SPP and BLE devices, attached USB printer-class and vendor-specific candidates. BLE discovery is explicit, filtered to the two existing advertised service UUIDs, bounded to eight seconds and 32 results, and stops on pause. Paired BLE devices may also be tried; unsupported/non-advertised unpaired models are not guaranteed discoverable.
- Android 12+ Nearby Devices permissions are contextual. Android 8–11 BLE discovery needs foreground location permission due to platform rules; the application does not read or store location. No background location or advertising permission.
- BLE verifies the exact service/characteristic pair before sending; prefers acknowledged writes, uses callback-negotiated MTU capped to 120 data bytes (default 20), serial callbacks and conservative pacing. API 33+ uses the byte-array write API. No-response completion is transport-level, not printer proof.
- Native printer screen follows the web light/dark theme for internal launches and the system theme for legacy launches. Bluetooth permissions do not imply encrypted printer links; some low-cost ESC/POS devices use unauthenticated BLE or insecure RFCOMM. Classic requires a paired device, and its insecure compatibility fallback occurs only before receipt data is sent. Use trusted nearby printers.
- All three transports share a process-wide transfer lock, bounded connection/write operations, and cleanup. USB permission is device/request-bound and requires another explicit Print tap. No auto-print or automatic replay.
- Receipt bytes are held only during one attempt, cleared afterward. The native screen discards its grant after the attempt; the existing signed grant remains server-redeemable until expiry (legacy compatibility), not a globally one-use token. A reprint requires another explicit preparation from the receipt page.
- If transfer fails, status is uncertain; inspect the paper before preparing another receipt. Success means transport acceptance, not physical paper output. Android system print/PDF remains available on the web receipt page.

## Validation

Use the device matrix; include both paper widths, both BLE profiles, acknowledged/no-response writes, MTU 23 and larger, paired/unpaired discovery, API 26–30 location denial, API 31+ Nearby Devices denial, USB permission/denial and unplug, Classic connect timeout, background/rotation/close, UPI raster QR, long receipts, and failure after partial output. Verify no duplicate sale and no automatic receipt resend. Record printer manufacturer/model/firmware, OS, build SHA and outcome.

No Wi-Fi/network printer, proprietary protocol, offline financial writes, or unattended printing is introduced. Browser/PWA Web Bluetooth remains a separate supported transport.
