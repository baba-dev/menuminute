package com.bababuilds.menuminute;

import java.util.UUID;

/** Keep these exact service/characteristic pairs aligned with thermal-ble.ts. */
final class PrinterProfiles {
    static final UUID[] SERVICES = {
        UUID.fromString("0000ffe0-0000-1000-8000-00805f9b34fb"),
        UUID.fromString("49535343-fe7d-4ae5-8fa9-9fafd205e455")
    };
    static final UUID[] WRITERS = {
        UUID.fromString("0000ffe1-0000-1000-8000-00805f9b34fb"),
        UUID.fromString("49535343-8841-43f4-a8d4-ecbe34729bb3")
    };

    // ATT writes have three bytes of overhead. Cap even large negotiated MTUs:
    // inexpensive ESC/POS printers often have small receive buffers.
    static int chunkSize(int mtu) {
        return Math.min(120, Math.max(20, mtu - 3));
    }

    private PrinterProfiles() {}
}
