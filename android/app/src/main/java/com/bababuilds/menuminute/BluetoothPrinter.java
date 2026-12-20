package com.bababuilds.menuminute;

import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothClass;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothSocket;
import android.content.Context;
import java.io.IOException;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import android.os.SystemClock;

/**
 * Bluetooth Classic (RFCOMM / Serial Port Profile) transport. Printers must be paired first in Android
 * settings. Callers must hold BLUETOOTH_CONNECT on Android 12+ before calling any method here.
 */
@SuppressLint("MissingPermission")
final class BluetoothPrinter {
    private static final UUID SPP = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
    private static final int CHUNK = 512;

    private BluetoothPrinter() {}

    static BluetoothAdapter adapter(Context context) {
        BluetoothManager manager = (BluetoothManager) context.getSystemService(Context.BLUETOOTH_SERVICE);
        return manager == null ? null : manager.getAdapter();
    }

    static List<PrinterOption> bonded(Context context) {
        List<PrinterOption> result = new ArrayList<>();
        BluetoothAdapter adapter = adapter(context);
        if (adapter == null || !adapter.isEnabled()) return result;
        for (BluetoothDevice device : adapter.getBondedDevices()) {
            BluetoothClass klass = device.getBluetoothClass();
            boolean imaging = klass != null && klass.getMajorDeviceClass() == BluetoothClass.Device.Major.IMAGING;
            String name = device.getName() == null ? device.getAddress() : device.getName();
            if (device.getType() != BluetoothDevice.DEVICE_TYPE_LE)
                result.add(new PrinterOption(PrinterOption.BLUETOOTH, device.getAddress(), name + " · Bluetooth Classic", imaging));
            if (device.getType() == BluetoothDevice.DEVICE_TYPE_LE || device.getType() == BluetoothDevice.DEVICE_TYPE_DUAL)
                result.add(new PrinterOption(PrinterOption.BLE, device.getAddress(), name + " · Bluetooth LE (paired)", imaging));
        }
        return result;
    }

    /** Blocking. Tries the secure RFCOMM channel, then the insecure one (some printers need it). */
    static void print(Context context, String address, byte[] data) throws IOException {
        BluetoothAdapter adapter = adapter(context);
        if (adapter == null || !adapter.isEnabled()) throw new IOException("Turn Bluetooth on and try again.");
        BluetoothDevice device;
        try {
            device = adapter.getRemoteDevice(address);
        } catch (IllegalArgumentException e) {
            throw new IOException("That printer is no longer available.");
        }
        if (device.getBondState() != BluetoothDevice.BOND_BONDED)
            throw new IOException("Pair this printer in Android settings first.");
        // No discovery is started by the Classic path; cancelDiscovery requires SCAN on API 31+.
        if (android.os.Build.VERSION.SDK_INT < 31 || context.checkSelfPermission(android.Manifest.permission.BLUETOOTH_SCAN) == android.content.pm.PackageManager.PERMISSION_GRANTED)
            adapter.cancelDiscovery();
        ScheduledExecutorService watchdog = Executors.newSingleThreadScheduledExecutor();
        long deadline = SystemClock.elapsedRealtime() + 120_000;
        ScheduledFuture<?> transferTimeout = null;
        try {
            BluetoothSocket socket = null;
            IOException failure = null;
            for (int attempt = 0; attempt < 2 && socket == null; attempt++) {
                if (Thread.currentThread().isInterrupted()) throw new IOException("Print cancelled.");
                BluetoothSocket candidate = null;
                try {
                    candidate = attempt == 0
                            ? device.createRfcommSocketToServiceRecord(SPP)
                            : device.createInsecureRfcommSocketToServiceRecord(SPP);
                    final BluetoothSocket connecting = candidate;
                    ScheduledFuture<?> timeout = watchdog.schedule(() -> closeQuietly(connecting), 12, TimeUnit.SECONDS);
                    try { candidate.connect(); } finally { timeout.cancel(false); }
                    socket = candidate;
                } catch (IOException e) {
                    failure = e;
                    closeQuietly(candidate);
                }
            }
            if (socket == null) {
                throw new IOException("Could not connect. Make sure the printer is on, in range and paired.", failure);
            }
            final BluetoothSocket connected = socket;
            transferTimeout = watchdog.schedule(() -> closeQuietly(connected), Math.max(1, deadline-SystemClock.elapsedRealtime()), TimeUnit.MILLISECONDS);
            try {
                OutputStream out = socket.getOutputStream();
                for (int offset = 0; offset < data.length; offset += CHUNK) {
                    if (Thread.currentThread().isInterrupted() || SystemClock.elapsedRealtime() >= deadline)
                        throw new IOException("Printer transfer interrupted or timed out.");
                    out.write(data, offset, Math.min(CHUNK, data.length - offset));
                    out.flush();
                    // Cheap printers have tiny buffers; pacing prevents dropped or garbled lines.
                    Thread.sleep(15);
                }
                Thread.sleep(400); // let the printer drain before the link is closed
                if (SystemClock.elapsedRealtime() >= deadline) throw new IOException("Printer transfer timed out.");
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new IOException("Printing was interrupted.");
            } finally {
                closeQuietly(socket);
            }
        } finally {
            if (transferTimeout != null) transferTimeout.cancel(false);
            watchdog.shutdownNow();
        }
    }

    private static void closeQuietly(BluetoothSocket socket) {
        if (socket == null) return;
        try {
            socket.close();
        } catch (IOException ignored) {
            // Nothing useful to do.
        }
    }
}
