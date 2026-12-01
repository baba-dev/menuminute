package com.bababuilds.menuminute;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.webkit.CookieManager;
import android.webkit.URLUtil;
import android.widget.Toast;
import androidx.core.content.FileProvider;
import org.json.JSONObject;
import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.BiConsumer;

/** Same-origin authenticated downloads, with redirects forbidden to avoid leaking cookies. */
final class NativeDownloads {
    private final Activity activity;
    private volatile boolean closed;
    private final ExecutorService worker = new ThreadPoolExecutor(1, 1, 0L, TimeUnit.MILLISECONDS,
        new ArrayBlockingQueue<>(1), new ThreadPoolExecutor.AbortPolicy());
    private final AtomicBoolean transferring = new AtomicBoolean();
    private static final long TOTAL_MS = 60_000;
    private static final long CACHE_LIMIT = 100L * 1024 * 1024;
    private final Handler main = new Handler(Looper.getMainLooper());
    private static final int LIMIT = 20 * 1024 * 1024;
    NativeDownloads(Activity activity) {
        this.activity = activity;
        worker.execute(() -> {
            long cutoff = System.currentTimeMillis() - 24L * 60 * 60 * 1000;
            for (String folder : new String[]{"downloads", "camera"}) {
                File[] entries = new File(activity.getCacheDir(), folder).listFiles();
                if (entries != null) for (File file : entries) if (file.isFile() && file.lastModified() < cutoff) file.delete();
            }
        });
    }

    private boolean enqueue(Runnable job) {
        if (closed || !transferring.compareAndSet(false, true)) return false;
        try {
            worker.execute(() -> {
                try { if (!closed) job.run(); }
                finally { transferring.set(false); }
            });
            return true;
        } catch (RejectedExecutionException rejected) {
            transferring.set(false);
            return false;
        }
    }

    void download(Uri uri, String ua, String disposition, String mime) {
        if (closed || !MainActivity.trusted(uri)) return;
        String cookie = CookieManager.getInstance().getCookie(uri.toString());
        if (!enqueue(() -> {
            long deadline = android.os.SystemClock.elapsedRealtime() + TOTAL_MS;
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(uri.toString()).openConnection();
                connection.setInstanceFollowRedirects(false);
                connection.setUseCaches(false);
                connection.setConnectTimeout(10000);
                connection.setReadTimeout(20000);
                if (cookie != null) connection.setRequestProperty("Cookie", cookie);
                if (ua != null) connection.setRequestProperty("User-Agent", ua);
                if (connection.getResponseCode() != 200 || connection.getContentLengthLong() > LIMIT)
                    throw new IOException("Download unavailable");
                String type = connection.getContentType();
                String name = URLUtil.guessFileName(uri.toString(), connection.getHeaderField("Content-Disposition"), type);
                try (InputStream input = connection.getInputStream()) { save(input, name, type, deadline); }
            } catch (Exception e) { notifyFailure(); }
            finally { if (connection != null) connection.disconnect(); }
        })) notifyBusy();
    }

    void saveBlob(JSONObject req, BiConsumer<Object,String> done) {
        if (closed) { done.accept(null,"Download unavailable"); return; }
        String data = req.optString("data");
        int comma = data.indexOf(',');
        if (!data.startsWith("data:") || comma < 0 || comma > 150 || !data.substring(0,comma).endsWith(";base64")
            || data.length() > 17_000_000) { done.accept(null,"Invalid download"); return; }
        String type = data.substring(5,comma-7);
        if (!enqueue(() -> {
            byte[] bytes = null;
            try {
                bytes = android.util.Base64.decode(data.substring(comma+1), android.util.Base64.DEFAULT);
                if (bytes.length > LIMIT) throw new IOException("Too large");
                String name = URLUtil.guessFileName("https://food.bababuilds.com/download", null, type);
                save(new ByteArrayInputStream(bytes), name, type, android.os.SystemClock.elapsedRealtime() + TOTAL_MS);
                main.post(() -> done.accept(true,null));
            } catch (Exception e) { notifyFailure(); main.post(() -> done.accept(null,"Download unavailable")); }
            finally { if (bytes != null) java.util.Arrays.fill(bytes, (byte)0); }
        })) done.accept(null,"Another download is active. Try again when it finishes.");
    }

    private void save(InputStream input, String name, String type, long deadline) throws IOException {
        File dir = new File(activity.getCacheDir(), "downloads");
        if (!dir.exists() && !dir.mkdirs()) throw new IOException("Storage unavailable");
        String safe = name.replaceAll("[^A-Za-z0-9._-]", "_");
        if (safe.length() > 100) safe = safe.substring(safe.length()-100);
        final File file;
        synchronized (this) {
            if (closed) throw new IOException("Download cancelled");
            File[] existing = dir.listFiles();
            long used = 0;
            if (existing == null || existing.length >= 32) throw new IOException("Download cache full");
            for (File entry : existing) if (entry.isFile()) used += entry.length();
            if (used > CACHE_LIMIT - LIMIT) throw new IOException("Download cache full");
            file = File.createTempFile("mm-", "-" + safe, dir);
        }
        try (OutputStream out = new FileOutputStream(file)) {
            byte[] buf = new byte[8192]; int n, total=0;
            while ((n=input.read(buf)) != -1) {
                if (closed || Thread.currentThread().isInterrupted() || android.os.SystemClock.elapsedRealtime() >= deadline)
                    throw new IOException("Download cancelled or timed out");
                total += n; if (total > LIMIT) throw new IOException("Download too large");
                out.write(buf,0,n);
            }
        } catch (IOException e) { file.delete(); throw e; }
        Uri content = FileProvider.getUriForFile(activity,activity.getPackageName()+".fileprovider",file);
        main.post(() -> {
            if (closed || activity.isFinishing() || activity.isDestroyed()) { file.delete(); return; }
            Intent share = new Intent(Intent.ACTION_SEND).setType(type == null ? "application/octet-stream" : type.split(";")[0])
                .putExtra(Intent.EXTRA_STREAM,content).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            share.setClipData(android.content.ClipData.newRawUri("Download",content));
            try { activity.startActivity(Intent.createChooser(share,"Save or share MenuMinute file")); }
            catch (Exception unavailable) { notifyFailure(); }
        });
    }
    private void notifyBusy() { main.post(() -> {
        if (!closed) Toast.makeText(activity,"Another download is active. Try again later.",Toast.LENGTH_SHORT).show();
    }); }
    private void notifyFailure() { main.post(() -> {
        if (!closed) Toast.makeText(activity,"Download failed. Please retry.",Toast.LENGTH_LONG).show();
    }); }
    void close() { closed = true; worker.shutdownNow(); }
    synchronized void clearPrivateFiles() {
        close();
        for (String folder : new String[]{"downloads","camera"}) {
            File[] entries = new File(activity.getCacheDir(), folder).listFiles();
            if (entries == null) continue;
            for (File file : entries) if (file.isFile()) {
                try {
                    Uri uri = FileProvider.getUriForFile(activity,activity.getPackageName()+".fileprovider",file);
                    activity.revokeUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                } catch (RuntimeException ignored) {}
                file.delete();
            }
        }
    }
}
