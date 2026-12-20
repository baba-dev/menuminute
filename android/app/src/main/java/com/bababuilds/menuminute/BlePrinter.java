package com.bababuilds.menuminute;

import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.BluetoothStatusCodes;
import android.content.Context;
import android.os.Build;
import android.os.SystemClock;
import java.io.IOException;
import java.util.Arrays;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.TimeUnit;

/** One short-lived, serial GATT connection per explicit print. Never retries a write. */
@SuppressLint({"MissingPermission", "Deprecated"})
final class BlePrinter {
    private static final long TOTAL_MS = 120_000;
    private static final long STEP_MS = 10_000;

    private static final class Event {
        final String kind;
        final int status;
        final int mtu;
        final BluetoothGattCharacteristic characteristic;
        Event(String kind, int status, int mtu, BluetoothGattCharacteristic characteristic) {
            this.kind = kind; this.status = status; this.mtu = mtu; this.characteristic = characteristic;
        }
    }

    private static final class Link extends BluetoothGattCallback {
        final ArrayBlockingQueue<Event> events = new ArrayBlockingQueue<>(16);
        volatile boolean disconnected;
        volatile boolean overflow;
        private void publish(Event event) { if (!events.offer(event)) overflow = true; }
        @Override public void onConnectionStateChange(BluetoothGatt gatt, int status, int state) {
            if (status == BluetoothGatt.GATT_SUCCESS && state == BluetoothProfile.STATE_CONNECTED)
                publish(new Event("connect", status, 23, null));
            else if (status != BluetoothGatt.GATT_SUCCESS || state == BluetoothProfile.STATE_DISCONNECTED) {
                disconnected = true;
                publish(new Event("disconnect", status, 23, null));
            }
        }
        @Override public void onServicesDiscovered(BluetoothGatt gatt, int status) {
            publish(new Event("services", status, 23, null));
        }
        @Override public void onMtuChanged(BluetoothGatt gatt, int mtu, int status) {
            publish(new Event("mtu", status, mtu, null));
        }
        @Override public void onCharacteristicWrite(BluetoothGatt gatt, BluetoothGattCharacteristic characteristic, int status) {
            publish(new Event("write", status, 23, characteristic));
        }
        void check(long deadline) throws IOException {
            if (Thread.currentThread().isInterrupted()) throw new IOException("Print cancelled.");
            if (disconnected || overflow) throw new IOException("BLE printer disconnected.");
            if (SystemClock.elapsedRealtime() >= deadline) throw new IOException("Printer transfer timed out.");
        }
        Event await(String kind, BluetoothGattCharacteristic characteristic, long deadline)
                throws IOException, InterruptedException {
            long until = Math.min(deadline, SystemClock.elapsedRealtime() + STEP_MS);
            while (true) {
                check(until);
                Event event = events.poll(Math.min(250, Math.max(1, until - SystemClock.elapsedRealtime())), TimeUnit.MILLISECONDS);
                if (event == null) continue;
                if ("disconnect".equals(event.kind)) throw new IOException("BLE printer disconnected.");
                // Unsolicited MTU changes are possible; ignore them outside the MTU phase.
                if ("mtu".equals(event.kind) && !"mtu".equals(kind)) continue;
                if (!kind.equals(event.kind) || (characteristic != null && event.characteristic != characteristic))
                    throw new IOException("Unexpected BLE operation response.");
                if (event.status != BluetoothGatt.GATT_SUCCESS && !"mtu".equals(kind))
                    throw new IOException("BLE operation failed.");
                return event;
            }
        }
    }

    static void print(Context context, String address, byte[] data) throws IOException {
        BluetoothAdapter adapter = BluetoothPrinter.adapter(context);
        if (adapter == null || !adapter.isEnabled()) throw new IOException("Turn Bluetooth on and try again.");
        if (!BluetoothAdapter.checkBluetoothAddress(address)) throw new IOException("Invalid printer address.");
        long deadline = SystemClock.elapsedRealtime() + TOTAL_MS;
        Link link = new Link();
        BluetoothGatt gatt = null;
        try {
            BluetoothDevice device = adapter.getRemoteDevice(address);
            gatt = device.connectGatt(context, false, link, BluetoothDevice.TRANSPORT_LE);
            if (gatt == null) throw new IOException("Could not connect to BLE printer.");
            link.await("connect", null, deadline);
            if (!gatt.discoverServices()) throw new IOException("Could not discover printer services.");
            link.await("services", null, deadline);
            BluetoothGattCharacteristic writer = null;
            for (int i = 0; i < PrinterProfiles.SERVICES.length; i++) {
                BluetoothGattService service = gatt.getService(PrinterProfiles.SERVICES[i]);
                if (service == null) continue;
                BluetoothGattCharacteristic candidate = service.getCharacteristic(PrinterProfiles.WRITERS[i]);
                if (candidate != null && (candidate.getProperties() &
                    (BluetoothGattCharacteristic.PROPERTY_WRITE | BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE)) != 0) {
                    writer = candidate;
                    break;
                }
            }
            if (writer == null) throw new IOException("No supported ESC/POS BLE service. No receipt data was sent.");
            int mtu = 23;
            // Android 14+ may negotiate 517 instead of the requested value. Use the callback,
            // not the requested number. If the operation times out, abort rather than overlap it.
            if (gatt.requestMtu(123)) {
                Event result = link.await("mtu", null, deadline);
                if (result.status == BluetoothGatt.GATT_SUCCESS) mtu = result.mtu;
            }
            int chunk = PrinterProfiles.chunkSize(mtu);
            boolean acknowledged = (writer.getProperties() & BluetoothGattCharacteristic.PROPERTY_WRITE) != 0;
            int type = acknowledged ? BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
                : BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE;
            for (int offset = 0; offset < data.length; offset += chunk) {
                link.check(deadline);
                byte[] bytes = Arrays.copyOfRange(data, offset, Math.min(data.length, offset + chunk));
                boolean queued;
                if (Build.VERSION.SDK_INT >= 33) {
                    queued = gatt.writeCharacteristic(writer, bytes, type) == BluetoothStatusCodes.SUCCESS;
                } else {
                    writer.setWriteType(type);
                    queued = writer.setValue(bytes) && gatt.writeCharacteristic(writer);
                }
                if (!queued) throw new IOException("BLE printer rejected a write.");
                // Android reports completion for both write types. No-response completion
                // is local transport acceptance, not proof that the printer received it.
                link.await("write", writer, deadline);
                Thread.sleep(acknowledged ? 15 : 40);
            }
            Thread.sleep(400);
            link.check(deadline);
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new IOException("Print interrupted. Check the paper before retrying.");
        } finally {
            if (gatt != null) {
                try { gatt.disconnect(); } catch (RuntimeException ignored) {}
                try { gatt.close(); } catch (RuntimeException ignored) {}
            }
        }
    }

    private BlePrinter() {}
}
