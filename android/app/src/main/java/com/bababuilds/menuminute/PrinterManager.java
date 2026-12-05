package com.bababuilds.menuminute;

import android.content.Context;
import android.hardware.usb.UsbDevice;
import java.io.IOException;
import java.util.concurrent.locks.ReentrantLock;

/** Process-wide single transfer lane. No transport fallback after sending receipt bytes. */
final class PrinterManager {
    private static final ReentrantLock LANE = new ReentrantLock();
    static void print(Context context, PrinterOption option, byte[] bytes) throws IOException {
        if (bytes == null || bytes.length == 0 || bytes.length > 256 * 1024)
            throw new IOException("Invalid receipt size.");
        if (!LANE.tryLock()) throw new IOException("Another printer transfer is active.");
        try {
            switch (option.kind) {
                case PrinterOption.BLE: BlePrinter.print(context, option.id, bytes); break;
                case PrinterOption.BLUETOOTH: BluetoothPrinter.print(context, option.id, bytes); break;
                case PrinterOption.USB:
                    UsbDevice device = UsbPrinter.find(context, option.id);
                    if (device == null) throw new IOException("USB printer disconnected.");
                    UsbPrinter.print(context, device, bytes);
                    break;
                default: throw new IOException("Unsupported printer transport.");
            }
        } finally {
            LANE.unlock();
        }
    }
    private PrinterManager() {}
}
