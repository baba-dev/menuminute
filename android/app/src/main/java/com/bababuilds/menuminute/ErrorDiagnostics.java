package com.bababuilds.menuminute;

import java.net.URI;
import java.text.SimpleDateFormat;
import java.util.ArrayDeque;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;

/**
 * In-memory, user-initiated connection report for the native error screen.
 *
 * Nothing here is uploaded or persisted: the report exists only while the process lives and leaves
 * the device only when the user taps Copy or Share. It records no cookies, request headers, request
 * bodies, query strings, fragments or long identifiers, and only a fixed allow-list of response
 * headers. Pure Java (no Android types) so the redaction rules are unit-testable on the JVM.
 */
final class ErrorDiagnostics {
    static final int MAX_EVENTS = 25;
    private static final int MAX_LINE = 240;
    // Response headers worth reading when diagnosing an edge/origin failure. Never Set-Cookie.
    private static final String[] HEADER_ALLOW_LIST = {
        "server", "cf-ray", "cf-cache-status", "date", "content-type", "content-length",
        "retry-after", "age", "via", "x-request-id", "x-powered-by", "cache-control",
        "x-nextjs-cache", "x-vercel-id", "cf-speculation-refused", "x-frame-options"
    };

    private final ArrayDeque<String> events = new ArrayDeque<>();
    private String failure;
    private String request;
    private String phase;
    private Map<String, String> headers = new LinkedHashMap<>();
    private Boolean appHeadersPresent;
    private long failedAtMs;

    synchronized void clear() {
        failure = null;
        request = null;
        phase = null;
        headers = new LinkedHashMap<>();
        appHeadersPresent = null;
        failedAtMs = 0;
    }

    synchronized void recordHttpFailure(String method, String url, int status, String reason,
                                        Map<String, String> responseHeaders, String phaseLabel) {
        failure = "HTTP " + status + (reason == null || reason.isEmpty() ? "" : " " + clip(reason, 60));
        request = describeRequest(method, url);
        phase = phaseLabel;
        failedAtMs = System.currentTimeMillis();
        headers = new LinkedHashMap<>();
        appHeadersPresent = false;
        if (responseHeaders != null) {
            Map<String, String> lower = new LinkedHashMap<>();
            for (Map.Entry<String, String> e : responseHeaders.entrySet())
                if (e.getKey() != null && e.getValue() != null) lower.put(e.getKey().toLowerCase(Locale.ROOT), e.getValue());
            for (String name : HEADER_ALLOW_LIST)
                if (lower.containsKey(name)) headers.put(name, clip(lower.get(name), 120));
            // MenuMinute's own pages always send a Content-Security-Policy. Cloudflare's generated error
            // responses do not (they do add X-Frame-Options, so that header proves nothing).
            appHeadersPresent = lower.containsKey("content-security-policy");
        }
    }

    synchronized void recordNetworkFailure(String method, String url, int code, String description, String phaseLabel) {
        failure = "Network error " + code + (description == null || description.isEmpty() ? "" : " (" + clip(description, 100) + ")");
        request = describeRequest(method, url);
        phase = phaseLabel;
        failedAtMs = System.currentTimeMillis();
        headers = new LinkedHashMap<>();
        appHeadersPresent = null;
    }

    synchronized void recordOther(String what, String phaseLabel) {
        failure = clip(what, MAX_LINE);
        request = null;
        phase = phaseLabel;
        failedAtMs = System.currentTimeMillis();
        headers = new LinkedHashMap<>();
        appHeadersPresent = null;
    }

    /** One line of context (sub-resource failure, page script error, retry) shown newest-last. */
    synchronized void recordEvent(String line) {
        if (line == null) return;
        if (events.size() >= MAX_EVENTS) events.removeFirst();
        events.addLast(timestamp(System.currentTimeMillis(), true) + " " + redactText(clip(line, MAX_LINE)));
    }

    synchronized String report(String environment) {
        StringBuilder sb = new StringBuilder("MenuMinute connection report\n");
        sb.append("Time (UTC): ").append(timestamp(failedAtMs == 0 ? System.currentTimeMillis() : failedAtMs, false)).append('\n');
        if (environment != null && !environment.isEmpty()) sb.append(environment.trim()).append('\n');
        sb.append("Failure: ").append(failure == null ? "none recorded" : failure).append('\n');
        if (request != null) sb.append("Request: ").append(request).append('\n');
        if (phase != null) sb.append("Phase: ").append(phase).append('\n');
        if (!headers.isEmpty()) {
            sb.append("Response headers:\n");
            for (Map.Entry<String, String> e : headers.entrySet())
                sb.append("  ").append(e.getKey()).append(": ").append(redactText(e.getValue())).append('\n');
        }
        if (appHeadersPresent != null) {
            sb.append("MenuMinute CSP header on response: ").append(appHeadersPresent ? "yes" : "NO").append('\n');
            if (headers.containsKey("cf-speculation-refused"))
                sb.append("Hint: Cloudflare refused a speculative prefetch (Speed Brain); this is not a page failure.\n");
            else if (!appHeadersPresent && headers.containsKey("server") && headers.get("server").toLowerCase(Locale.ROOT).contains("cloudflare"))
                sb.append("Hint: Cloudflare answered without the app's own headers, so the error was produced at the edge, not by the app.\n");
            else if (appHeadersPresent)
                sb.append("Hint: the app's own CSP header is present, so the response came from the application.\n");
        }
        if (!events.isEmpty()) {
            sb.append("Recent events (oldest first):\n");
            for (String line : events) sb.append("  ").append(line).append('\n');
        }
        return sb.toString();
    }

    /**
     * True for a browser speculative prefetch (Speculation Rules, e.g. Cloudflare Speed Brain), which is
     * not a page the user asked for. Cloudflare answers non-eligible prefetches with an empty 503 and
     * "cf-speculation-refused"; Chrome ignores that silently, so a native wrapper must not show an
     * error screen for it. Header names are matched case-insensitively; either map may be null.
     */
    static boolean isSpeculativePrefetch(Map<String, String> requestHeaders, Map<String, String> responseHeaders) {
        if (responseHeaders != null)
            for (String name : responseHeaders.keySet())
                if (name != null && name.equalsIgnoreCase("cf-speculation-refused")) return true;
        if (requestHeaders != null)
            for (Map.Entry<String, String> e : requestHeaders.entrySet()) {
                String name = e.getKey();
                if (name == null || e.getValue() == null) continue;
                if ((name.equalsIgnoreCase("sec-purpose") || name.equalsIgnoreCase("purpose"))
                    && e.getValue().toLowerCase(Locale.ROOT).contains("prefetch")) return true;
            }
        return false;
    }

    /** scheme://host/path only: drops userinfo, query and fragment; masks long identifier segments. */
    static String redactUrl(String raw) {
        if (raw == null || raw.isEmpty()) return "(none)";
        try {
            URI uri = new URI(raw.trim());
            String host = uri.getHost();
            if (uri.getScheme() == null || host == null) return "(unparseable)";
            StringBuilder path = new StringBuilder();
            String p = uri.getRawPath();
            if (p == null || p.isEmpty()) p = "/";
            for (String segment : p.split("/", -1)) {
                if (path.length() > 0 || !segment.isEmpty() || p.startsWith("/")) {
                    if (path.length() > 0 || p.startsWith("/")) path.append('/');
                }
                path.append(segment.matches("[A-Za-z0-9_.~-]{24,}") ? "…" : segment);
            }
            String out = path.toString().replaceAll("^//", "/");
            return uri.getScheme() + "://" + host + (uri.getPort() > 0 ? ":" + uri.getPort() : "") + clip(out, 160)
                + (uri.getRawQuery() != null ? "?…" : "");
        } catch (Exception e) {
            return "(unparseable)";
        }
    }

    /** Masks long token-like runs and obvious credential assignments in free text. */
    static String redactText(String text) {
        if (text == null) return "";
        return text
            .replaceAll("(?i)(token|secret|password|passwd|authorization|cookie|session|bearer)(\\s*[=:]\\s*)\\S+", "$1$2…")
            .replaceAll("[A-Za-z0-9_-]{24,}", "…")
            .replaceAll("[?&][^\\s]*", "?…");
    }

    private static String describeRequest(String method, String url) {
        return (method == null || method.isEmpty() ? "GET" : method) + " " + redactUrl(url);
    }

    private static String clip(String s, int max) {
        if (s == null) return "";
        String flat = s.replace('\n', ' ').replace('\r', ' ');
        return flat.length() <= max ? flat : flat.substring(0, max) + "…";
    }

    private static String timestamp(long ms, boolean timeOnly) {
        SimpleDateFormat f = new SimpleDateFormat(timeOnly ? "HH:mm:ss" : "yyyy-MM-dd HH:mm:ss'Z'", Locale.ROOT);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(new Date(ms));
    }
}
