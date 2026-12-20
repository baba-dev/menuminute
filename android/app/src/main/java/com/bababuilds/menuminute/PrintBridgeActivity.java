package com.bababuilds.menuminute;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.PendingIntent;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanFilter;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import android.os.SystemClock;
import android.provider.Settings;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.RadioButton;
import android.widget.RadioGroup;
import android.widget.ScrollView;
import android.widget.TextView;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

/** Foreground-only, explicit print/scan interactions. No receipt bytes persisted or replayed. */
@SuppressLint("MissingPermission")
public class PrintBridgeActivity extends Activity {
    private static final int CONNECT_PERMISSION = 41, SCAN_PERMISSION = 42;
    private static final Pattern GRANT = Pattern.compile("^[A-Za-z0-9_-]{20,1900}\\.[A-Za-z0-9_-]{20,200}$");
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final List<PrinterOption> printers = new ArrayList<>();
    private final Map<String, PrinterOption> discovered = new LinkedHashMap<>();
    private TextView status;
    private ProgressBar progress;
    private RadioGroup list;
    private Button printButton, testButton, refreshButton, pairButton, scanButton;
    private String grant;
    private boolean dark;
    private long grantReceived;
    private boolean busy, scanning, destroyed, foreground, receiverRegistered;
    private android.window.OnBackInvokedCallback busyBackCallback;
    private boolean busyBackRegistered;
    private volatile boolean cancelTransfer;
    private volatile Thread transferThread;
    private BluetoothLeScanner scanner;
    private ScanCallback scanCallback;
    private String usbAction;
    private PendingIntent usbRequest;
    private UsbDevice pendingUsb;
    private final Runnable scanTimeout = () -> stopScan(true);
    private final Runnable usbTimeout = () -> {
        clearUsbRequest();
        if (!destroyed) setBusy(false, "USB permission timed out. Tap Print to try again.");
    };

    private final BroadcastReceiver usbReceiver = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            if (usbAction == null || !usbAction.equals(intent.getAction()) || pendingUsb == null) return;
            UsbDevice expected = pendingUsb;
            UsbDevice returned = Build.VERSION.SDK_INT >= 33
                ? intent.getParcelableExtra(UsbManager.EXTRA_DEVICE, UsbDevice.class)
                : intent.getParcelableExtra(UsbManager.EXTRA_DEVICE);
            UsbManager manager = UsbPrinter.manager(PrintBridgeActivity.this);
            boolean allowed = returned != null && expected.equals(returned)
                && intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)
                && manager != null && manager.hasPermission(expected);
            clearUsbRequest();
            // Permission callback never sends receipt bytes. Require a fresh operator tap.
            setBusy(false, allowed ? "USB access allowed. Tap Print or Test print to continue."
                : "USB access was not granted. Other printers remain available.");
        }
    };

    @Override protected void onCreate(android.os.Bundle saved) {
        boolean systemDark = (getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_NIGHT_MASK)
            == android.content.res.Configuration.UI_MODE_NIGHT_YES;
        dark = getIntent() == null ? systemDark : getIntent().getBooleanExtra("mm_dark", systemDark);
        setTheme(dark ? R.style.Theme_MenuMinute_Print_Dark : R.style.Theme_MenuMinute_Print);
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        buildUi();
        if (saved == null) handleLaunch(getIntent());
        else setStatus("Printer screen restarted. Return to the receipt and prepare a new print.");
        refreshPrinters();
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        // An exported activity can receive a new intent while a transfer is active.
        // Never replace an in-flight job or change its receipt.
        if (busy || scanning) return;
        handleLaunch(intent);
    }

    @Override protected void onResume() {
        super.onResume();
        foreground = true;
        if (!busy && !scanning) refreshPrinters();
    }

    @Override protected void onPause() {
        foreground = false;
        stopScan(false);
        super.onPause();
    }

    @Override protected void onStop() {
        // A backgrounded receipt screen cannot initiate another transfer. Interrupt an
        // active one; blocked system I/O also has its own bounded timeout.
        cancelTransfer = true;
        Thread running = transferThread;
        if (running != null) running.interrupt();
        if (pendingUsb == null) grant = null;
        super.onStop();
    }

    @Override protected void onDestroy() {
        if (Build.VERSION.SDK_INT >= 33 && busyBackRegistered) {
            getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(busyBackCallback);
            busyBackRegistered = false;
        }
        destroyed = true;
        grant = null;
        stopScan(false);
        clearUsbRequest();
        handler.removeCallbacksAndMessages(null);
        worker.shutdownNow();
        super.onDestroy();
    }

    private void handleLaunch(Intent intent) {
        grant = null;
        grantReceived = 0;
        Uri data = intent == null ? null : intent.getData();
        setIntent(new Intent(this, PrintBridgeActivity.class)); // no bearer grant in retained intent
        if (data == null) {
            setStatus("Choose a printer and send a test page. No restaurant receipt is loaded.");
        } else if (!"menuminute-print".equals(data.getScheme()) || !"receipt".equals(data.getHost())) {
            setStatus("Invalid printer request.");
        } else {
            String candidate = data.getQueryParameter("grant");
            if (candidate != null && GRANT.matcher(candidate).matches()) {
                grant = candidate;
                grantReceived = SystemClock.elapsedRealtime();
                setStatus("Choose a printer, then tap Print. Receipt access is checked at that moment.");
            } else setStatus("Invalid or missing receipt grant. Return to the receipt and prepare again.");
        }
        list.clearCheck();
        updateButtons();
    }

    private boolean bluetoothPermitted() {
        return Build.VERSION.SDK_INT < 31 || checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT)
            == PackageManager.PERMISSION_GRANTED;
    }

    private boolean scanPermitted() {
        return Build.VERSION.SDK_INT >= 31
            ? bluetoothPermitted() && checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN) == PackageManager.PERMISSION_GRANTED
            : checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private void requestBluetooth() {
        if (Build.VERSION.SDK_INT >= 31 && !bluetoothPermitted()) {
            requestPermissions(new String[]{Manifest.permission.BLUETOOTH_CONNECT}, CONNECT_PERMISSION);
        } else {
            try { startActivity(new Intent(Settings.ACTION_BLUETOOTH_SETTINGS)); }
            catch (RuntimeException unavailable) { setStatus("Bluetooth settings are unavailable."); }
        }
    }

    private void startScan() {
        if (busy || scanning || !foreground) return;
        if (!getPackageManager().hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE)) {
            setStatus("This Android device does not support Bluetooth LE.");
            return;
        }
        if (!scanPermitted()) {
            String[] permissions = Build.VERSION.SDK_INT >= 31
                ? new String[]{Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT}
                : new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION};
            requestPermissions(permissions, SCAN_PERMISSION);
            return;
        }
        try {
            BluetoothAdapter adapter = BluetoothPrinter.adapter(this);
            scanner = adapter != null && adapter.isEnabled() ? adapter.getBluetoothLeScanner() : null;
            if (scanner == null) { setStatus("Turn Bluetooth on before searching."); return; }
            discovered.clear();
            List<ScanFilter> filters = new ArrayList<>();
            for (java.util.UUID service : PrinterProfiles.SERVICES)
                filters.add(new ScanFilter.Builder().setServiceUuid(new ParcelUuid(service)).build());
            scanning = true;
            scanCallback = new ScanCallback() {
                @Override public void onScanResult(int type, ScanResult result) {
                    handler.post(() -> {
                        if (!scanning || scanCallback != this || destroyed || !foreground || result == null
                            || result.getDevice() == null || discovered.size() >= 32) return;
                        try {
                            String address = result.getDevice().getAddress();
                            if (!BluetoothAdapter.checkBluetoothAddress(address)) return;
                            String name = result.getScanRecord() == null ? null : result.getScanRecord().getDeviceName();
                            if (name == null || name.trim().isEmpty()) name = "Nearby BLE printer";
                            name = name.replaceAll("[\\p{Cntrl}]", "").trim();
                            if (name.length() > 60) name = name.substring(0, 60);
                            discovered.put(address, new PrinterOption(PrinterOption.BLE, address,
                                name + " · BLE " + address.substring(address.length()-5), true));
                        } catch (RuntimeException ignored) {}
                    });
                }
                @Override public void onScanFailed(int error) {
                    handler.post(() -> {
                        if (scanCallback != this) return;
                        stopScan(false);
                        setStatus("BLE search failed. Check Bluetooth, permissions and printer advertising.");
                    });
                }
            };
            scanner.startScan(filters, new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(), scanCallback);
            handler.postDelayed(scanTimeout, 8000);
            setStatus("Searching for supported BLE printer services…");
            updateButtons();
        } catch (RuntimeException error) {
            stopScan(false);
            setStatus("Could not scan. Check Bluetooth and Android permissions.");
        }
    }

    private void stopScan(boolean showResult) {
        handler.removeCallbacks(scanTimeout);
        boolean wasScanning = scanning;
        scanning = false;
        if (scanner != null && scanCallback != null) {
            try { scanner.stopScan(scanCallback); } catch (RuntimeException ignored) {}
        }
        scanner = null;
        scanCallback = null;
        if (wasScanning && !destroyed) {
            refreshPrinters();
            if (showResult) setStatus(discovered.isEmpty()
                ? "No supported advertised BLE services found. Pair the printer in Android settings if supported, or use USB/Classic."
                : "Search complete. Select your printer and test the connection.");
        }
    }

    private void refreshPrinters() {
        if (destroyed || busy || scanning) return;
        String selected = selectedKey();
        Map<String, PrinterOption> options = new LinkedHashMap<>();
        try {
            if (bluetoothPermitted())
                for (PrinterOption option : BluetoothPrinter.bonded(this)) options.put(option.key(), option);
        } catch (RuntimeException ignored) {}
        if (scanPermitted()) for (PrinterOption option : discovered.values()) options.put(option.key(), option);
        try {
            for (PrinterOption option : UsbPrinter.attached(this)) options.put(option.key(), option);
        } catch (RuntimeException ignored) {}
        printers.clear();
        printers.addAll(options.values());
        printers.sort((a,b) -> a.likelyPrinter != b.likelyPrinter ? (a.likelyPrinter ? -1 : 1)
            : a.label.compareToIgnoreCase(b.label));
        list.clearCheck();
        list.removeAllViews();
        for (PrinterOption option : printers) {
            RadioButton radio = new RadioButton(this);
            radio.setId(View.generateViewId());
            radio.setTag(option.key());
            radio.setText(option.label);
            radio.setMinHeight(dp(48));
            radio.setTextSize(16);
            list.addView(radio, new RadioGroup.LayoutParams(-1,-2));
            if (option.key().equals(selected)) radio.setChecked(true);
        }
        if (printers.isEmpty()) {
            TextView empty = new TextView(this);
            empty.setText(R.string.print_no_printers);
            list.addView(empty);
        }
        // Never preselect the first device or a previous account's printer.
        updateButtons();
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code == CONNECT_PERMISSION) {
            refreshPrinters();
            setStatus(bluetoothPermitted() ? "Bluetooth allowed. Select a printer or search for BLE."
                : "Bluetooth access declined. USB printers still work.");
        } else if (code == SCAN_PERMISSION) {
            if (scanPermitted()) setStatus("Permission allowed. Tap Search BLE printers to scan.");
            else setStatus("BLE search permission declined. Paired printers and USB may still work.");
        }
    }

    private String selectedKey() {
        View checked = list.findViewById(list.getCheckedRadioButtonId());
        return checked == null ? null : (String)checked.getTag();
    }

    private PrinterOption selectedPrinter() {
        String key = selectedKey();
        for (PrinterOption option : printers) if (option.key().equals(key)) return option;
        return null;
    }

    private void onPrintTapped(boolean test) {
        if (busy || scanning || !foreground) return;
        PrinterOption option = selectedPrinter();
        if (option == null) return;
        if (!test && (grant == null || SystemClock.elapsedRealtime() - grantReceived >= 120_000)) {
            grant = null;
            setStatus("Receipt request expired. Return to the receipt and prepare a new print.");
            updateButtons();
            return;
        }
        if (!PrinterOption.USB.equals(option.kind) && !bluetoothPermitted()) {
            setStatus("Bluetooth permission changed. Allow it and select the printer again.");
            return;
        }
        if (PrinterOption.USB.equals(option.kind)) {
            UsbDevice device = UsbPrinter.find(this, option.id);
            UsbManager manager = UsbPrinter.manager(this);
            if (device == null || manager == null) { setStatus("USB printer disconnected."); refreshPrinters(); return; }
            if (!manager.hasPermission(device)) { requestUsb(manager, device); return; }
        }
        if (!option.likelyPrinter) {
            final String confirmedGrant = grant;
            new AlertDialog.Builder(this).setTitle("Confirm printer")
                .setMessage("This device has not identified itself as a standard printer. Confirm it is your ESC/POS printer.")
                .setNegativeButton("Cancel", null).setPositiveButton(test ? "Test print" : "Print", (dialog, which) -> {
                    if (foreground && !busy && option == selectedPrinter() && java.util.Objects.equals(confirmedGrant, grant)) runPrint(option, test);
                }).show();
            return;
        }
        runPrint(option, test);
    }

    private void requestUsb(UsbManager manager, UsbDevice device) {
        clearUsbRequest();
        try {
            usbAction = getPackageName() + ".USB_PERMISSION." + java.util.UUID.randomUUID();
            pendingUsb = device;
            IntentFilter filter = new IntentFilter(usbAction);
            if (Build.VERSION.SDK_INT >= 33) registerReceiver(usbReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
            else registerReceiver(usbReceiver, filter);
            receiverRegistered = true;
            // Android supplies the device and permission result. A random per-request
            // action and device/manager verification protect older receiver APIs.
            Intent intent = new Intent(usbAction).setPackage(getPackageName());
            int flags = PendingIntent.FLAG_ONE_SHOT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
            usbRequest = PendingIntent.getBroadcast(this, 0, intent, flags);
            setBusy(true, "Waiting for USB permission…");
            handler.postDelayed(usbTimeout, 45_000);
            manager.requestPermission(device, usbRequest);
        } catch (RuntimeException error) {
            clearUsbRequest();
            setBusy(false, "Could not request USB access.");
        }
    }

    private void clearUsbRequest() {
        handler.removeCallbacks(usbTimeout);
        pendingUsb = null;
        usbAction = null;
        if (usbRequest != null) usbRequest.cancel();
        usbRequest = null;
        if (receiverRegistered) {
            try { unregisterReceiver(usbReceiver); } catch (RuntimeException ignored) {}
            receiverRegistered = false;
        }
    }

    private void runPrint(PrinterOption option, boolean test) {
        if (busy || !foreground || (!test && grant == null)) return;
        if (!test && SystemClock.elapsedRealtime() - grantReceived >= 120_000) {
            grant = null;
            setBusy(false, "Receipt request expired. Prepare a new print.");
            return;
        }
        cancelTransfer = false;
        final String selectedGrant = test ? null : grant;
        if (!test) grant = null; // this screen will never reuse a receipt grant after an attempt
        setBusy(true, test ? "Sending test page…" : "Checking receipt access and sending…");
        worker.execute(() -> {
            transferThread = Thread.currentThread();
            byte[] bytes = null;
            boolean transferStarted = false;
            String result;
            try {
                if (cancelTransfer) throw new IOException("Print cancelled.");
                bytes = test ? testPage() : ReceiptDownloader.fetch(getString(R.string.print_api_url), selectedGrant);
                if (cancelTransfer || Thread.currentThread().isInterrupted()) throw new IOException("Print cancelled.");
                transferStarted = true;
                PrinterManager.print(getApplicationContext(), option, bytes);
                result = "Transfer complete. Check the paper; transport acceptance is not proof of printing.";
            } catch (IOException | RuntimeException error) {
                result = transferStarted
                    ? "Transfer incomplete or uncertain. Check the paper before preparing another receipt. No automatic retry."
                    : error instanceof ReceiptDownloader.PrintException ? error.getMessage()
                    : "Could not prepare receipt. Return to the receipt and prepare a new print.";
            } finally {
                if (bytes != null) Arrays.fill(bytes, (byte)0);
                transferThread = null;
            }
            final String message = result;
            runOnUiThread(() -> { if (!destroyed) setBusy(false, message); });
        });
    }

    private static byte[] testPage() {
        return ("\u001b@MenuMinute test print\nCheck alignment and paper width.\n\n\n").getBytes(StandardCharsets.US_ASCII);
    }

    private void confirmExit() {
        if (!busy) { finish(); return; }
        new AlertDialog.Builder(this).setTitle("Leave printer screen?")
            .setMessage("This transfer may be incomplete. Check the actual paper before preparing another receipt.")
            .setNegativeButton("Stay", null)
            .setPositiveButton("Leave", (dialog, which) -> finish()).show();
    }

    private void updateBusyBack() {
        if (Build.VERSION.SDK_INT < 33) return;
        if (busy && !busyBackRegistered) {
            if (busyBackCallback == null) busyBackCallback = this::confirmExit;
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, busyBackCallback);
            busyBackRegistered = true;
        } else if (!busy && busyBackRegistered) {
            getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(busyBackCallback);
            busyBackRegistered = false;
        }
    }

    @Override public void onBackPressed() {
        if (busy) confirmExit();
        else super.onBackPressed();
    }

    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }
    private void setStatus(String message) { status.setText(message); }
    private void setBusy(boolean value, String message) {
        busy = value;
        updateBusyBack();
        setStatus(message);
        updateButtons();
    }
    private void updateButtons() {
        boolean idle = !busy && !scanning;
        boolean selected = selectedPrinter() != null;
        printButton.setEnabled(idle && selected && grant != null);
        testButton.setEnabled(idle && selected);
        refreshButton.setEnabled(idle);
        pairButton.setEnabled(idle);
        scanButton.setEnabled(!busy);
        scanButton.setText(scanning ? "Stop BLE search" : "Search BLE printers");
        progress.setVisibility(busy || scanning ? View.VISIBLE : View.GONE);
        for (int i=0;i<list.getChildCount();i++) list.getChildAt(i).setEnabled(idle);
    }
    private Button button(String label, View.OnClickListener listener) {
        Button button = new Button(this);
        button.setText(label);
        button.setAllCaps(false);
        button.setMinHeight(dp(48));
        button.setOnClickListener(listener);
        return button;
    }
    private void buildUi() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(dp(20),dp(20),dp(20),dp(16));
        TextView title = new TextView(this);
        title.setText(R.string.print_title);
        title.setTextSize(22);
        if (Build.VERSION.SDK_INT >= 28) title.setAccessibilityHeading(true);
        root.addView(title);
        status = new TextView(this);
        status.setTextSize(15);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        status.setPadding(0,dp(8),0,dp(8));
        root.addView(status);
        progress = new ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal);
        progress.setIndeterminate(true);
        root.addView(progress,new LinearLayout.LayoutParams(-1,-2));
        TextView choose = new TextView(this);
        choose.setText(R.string.print_choose_printer);
        root.addView(choose);
        list = new RadioGroup(this);
        root.addView(list);
        printButton = button("Print receipt",v -> onPrintTapped(false));
        testButton = button("Test print",v -> onPrintTapped(true));
        refreshButton = button("Refresh paired / USB",v -> refreshPrinters());
        pairButton = button("Allow / pair Bluetooth",v -> requestBluetooth());
        scanButton = button("Search BLE printers",v -> { if (scanning) stopScan(true); else startScan(); });
        Button close = button("Close", v -> confirmExit());
        for (Button b : new Button[]{printButton,testButton,scanButton,refreshButton,pairButton,close})
            root.addView(b,new LinearLayout.LayoutParams(-1,-2));
        list.setOnCheckedChangeListener((group,id) -> updateButtons());
        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(getColor(dark ? R.color.mm_navigation_bar_dark : R.color.mm_navigation_bar));
        scroll.setFillViewport(true);
        scroll.addView(root);
        setContentView(scroll);
        // Handle mandatory edge-to-edge on API 36 without clipping native controls.
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            if (getWindow().getInsetsController() != null) {
                int appearance = android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                    | android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                getWindow().getInsetsController().setSystemBarsAppearance(dark ? 0 : appearance, appearance);
            }
            scroll.setOnApplyWindowInsetsListener((v,insets) -> {
                android.graphics.Insets bars = insets.getInsets(android.view.WindowInsets.Type.systemBars()
                    | android.view.WindowInsets.Type.displayCutout());
                v.setPadding(bars.left,bars.top,bars.right,bars.bottom);
                return insets;
            });
            scroll.requestApplyInsets();
        }
        updateButtons();
    }
}
