package com.worshiptogether.app;

import java.net.URI;

final class PageRetry {
    private PageRetry() {}

    // Only retry top-level page reads on our configured server. A failed photo,
    // API request or form post must never interrupt a service or replay a write.
    static boolean allowed(String server, String target, boolean mainFrame, String method, int status) {
        if (!mainFrame || !"GET".equals(method) || server == null || target == null) return false;
        if (status != 0 && (status < 500 || status > 599)) return false;
        try {
            URI origin = URI.create(server);
            URI page = URI.create(target);
            return ("https".equals(origin.getScheme()) || "http".equals(origin.getScheme()))
                && origin.getHost() != null && origin.getRawUserInfo() == null
                && origin.getScheme().equalsIgnoreCase(page.getScheme())
                && origin.getRawAuthority().equalsIgnoreCase(page.getRawAuthority());
        } catch (IllegalArgumentException ignored) {
            return false;
        }
    }
}
