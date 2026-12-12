package com.worshiptogether.app;

final class PageRetry {
    private PageRetry() {}

    // Only retry top-level page reads on our configured server. A failed photo,
    // API request or form post must never interrupt a service or replay a write.
    static boolean allowed(String server, String target, boolean mainFrame, String method, int status) {
        if (!mainFrame || !"GET".equals(method)) return false;
        if (status != 0 && (status < 500 || status > 599)) return false;
        return WebViewOrigin.matches(server, target);
    }
}
