package com.bababuilds.menuminute;

import org.junit.Test;
import java.util.HashMap;
import java.util.Map;
import static org.junit.Assert.*;

public class ErrorDiagnosticsTest {
    private static Map<String, String> headers(String... kv) {
        Map<String, String> m = new HashMap<>();
        for (int i = 0; i < kv.length; i += 2) m.put(kv[i], kv[i + 1]);
        return m;
    }

    @Test public void urlKeepsHostAndPathButDropsQueryAndIdentifiers() {
        String url = "https://food.bababuilds.com/api/organizations/org-938bb309b33ac947e6e4d243f3665d238253a639d5d0da5651eb8411d20d2105/pos?token=abc#frag";
        String out = ErrorDiagnostics.redactUrl(url);
        assertTrue(out, out.startsWith("https://food.bababuilds.com/api/organizations/"));
        assertFalse(out, out.contains("938bb309"));
        assertFalse(out, out.contains("token=abc"));
        assertFalse(out, out.contains("frag"));
        assertTrue(out, out.endsWith("/pos?…"));
    }

    @Test public void userInfoNeverAppears() {
        String out = ErrorDiagnostics.redactUrl("https://user:secret@food.bababuilds.com/dashboard/menu");
        assertEquals("https://food.bababuilds.com/dashboard/menu", out);
    }

    @Test public void garbageUrlIsHandled() {
        assertEquals("(none)", ErrorDiagnostics.redactUrl(null));
        assertEquals("(unparseable)", ErrorDiagnostics.redactUrl("not a url"));
    }

    @Test public void reportKeepsOnlyAllowListedHeaders() {
        ErrorDiagnostics d = new ErrorDiagnostics();
        d.recordHttpFailure("GET", "https://food.bababuilds.com/dashboard/menu?x=1", 503, "Service Unavailable",
            headers("Server", "cloudflare", "CF-RAY", "a65139abadbd2449-SIN", "Set-Cookie", "session=abcdefghijklmnopqrstuvwxyz0123",
                "Authorization", "Bearer abcdefghijklmnopqrstuvwxyz", "Retry-After", "30"), "in-app navigation");
        String r = d.report("App: 1.0 (1)");
        assertTrue(r, r.contains("Failure: HTTP 503 Service Unavailable"));
        assertTrue(r, r.contains("Request: GET https://food.bababuilds.com/dashboard/menu?…"));
        assertTrue(r, r.contains("cf-ray: a65139abadbd2449-SIN"));
        assertTrue(r, r.contains("retry-after: 30"));
        assertFalse(r, r.toLowerCase().contains("set-cookie"));
        assertFalse(r, r.toLowerCase().contains("authorization"));
        assertFalse(r, r.contains("abcdefghijklmnopqrstuvwxyz"));
        assertTrue(r, r.contains("App: 1.0 (1)"));
    }

    @Test public void edgeGeneratedErrorIsDistinguishedFromAppError() {
        ErrorDiagnostics edge = new ErrorDiagnostics();
        edge.recordHttpFailure("GET", "https://food.bababuilds.com/", 504, "Gateway Time-out",
            headers("server", "cloudflare", "cf-ray", "1-SIN"), "startup");
        String e = edge.report("");
        assertTrue(e, e.contains("CSP header on response: NO"));
        assertTrue(e, e.contains("produced at the edge"));

        ErrorDiagnostics app = new ErrorDiagnostics();
        app.recordHttpFailure("GET", "https://food.bababuilds.com/", 500, "Internal Server Error",
            headers("server", "cloudflare", "content-security-policy", "default-src 'self'"), "startup");
        String a = app.report("");
        assertTrue(a, a.contains("CSP header on response: yes"));
        assertTrue(a, a.contains("came from the application"));
    }

    @Test public void cloudflareErrorPagesCarryFrameOptionsSoOnlyCspProvesTheApp() {
        ErrorDiagnostics d = new ErrorDiagnostics();
        d.recordHttpFailure("GET", "https://food.bababuilds.com/", 503, "",
            headers("server", "cloudflare", "x-frame-options", "SAMEORIGIN"), "startup");
        String r = d.report("");
        assertTrue(r, r.contains("CSP header on response: NO"));
        assertTrue(r, r.contains("produced at the edge"));
    }

    @Test public void speculativePrefetchIsRecognisedFromEitherSide() {
        assertTrue(ErrorDiagnostics.isSpeculativePrefetch(null, headers("CF-Speculation-Refused", "prefetch refused: not eligible")));
        assertTrue(ErrorDiagnostics.isSpeculativePrefetch(headers("Sec-Purpose", "prefetch"), null));
        assertTrue(ErrorDiagnostics.isSpeculativePrefetch(headers("sec-purpose", "prefetch;anonymous-client-ip"), headers()));
        assertTrue(ErrorDiagnostics.isSpeculativePrefetch(headers("Purpose", "Prefetch"), null));
    }

    @Test public void ordinaryRequestsAreNeverTreatedAsPrefetch() {
        assertFalse(ErrorDiagnostics.isSpeculativePrefetch(null, null));
        assertFalse(ErrorDiagnostics.isSpeculativePrefetch(headers("Accept", "text/html", "Sec-Fetch-Dest", "document"),
            headers("server", "cloudflare", "retry-after", "30")));
        assertFalse(ErrorDiagnostics.isSpeculativePrefetch(headers("Sec-Purpose", "prerender"), null));
    }

    @Test public void refusedPrefetchHintIsShown() {
        ErrorDiagnostics d = new ErrorDiagnostics();
        d.recordHttpFailure("GET", "https://food.bababuilds.com/dashboard/orders", 503, "",
            headers("server", "cloudflare", "cf-speculation-refused", "prefetch refused: not eligible"), "in-app navigation");
        assertTrue(d.report(""), d.report("").contains("refused a speculative prefetch"));
    }

    @Test public void eventLogIsBoundedAndRedacted() {
        ErrorDiagnostics d = new ErrorDiagnostics();
        for (int i = 0; i < ErrorDiagnostics.MAX_EVENTS + 10; i++) d.recordEvent("event-" + i);
        d.recordEvent("Page script error: token=abcdefghijklmnopqrstuvwxyz0123456789 failed");
        String r = d.report("");
        assertFalse(r, r.contains("event-0\n"));
        assertFalse(r, r.contains("event-10\n"));
        assertTrue(r, r.contains("event-34"));
        assertFalse(r, r.contains("abcdefghijklmnopqrstuvwxyz"));
        int lines = r.split("\n").length;
        assertTrue(lines < 60);
    }

    @Test public void clearDropsPreviousFailureButNotEvents() {
        ErrorDiagnostics d = new ErrorDiagnostics();
        d.recordNetworkFailure("GET", "https://food.bababuilds.com/", -8, "net::ERR_TIMED_OUT", "startup");
        d.recordEvent("kept");
        d.clear();
        String r = d.report("");
        assertTrue(r, r.contains("Failure: none recorded"));
        assertTrue(r, r.contains("kept"));
    }
}
