package com.worshiptogether.app;

import java.net.URI;

final class WebViewOrigin {
    private WebViewOrigin() {}

    static boolean matches(String server, String target) {
        if (server == null || target == null) return false;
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
