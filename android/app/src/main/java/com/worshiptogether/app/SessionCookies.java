package com.worshiptogether.app;

/** Persist WebView cookie changes before Android can stop the app. Never read or clear other cookies. */
final class SessionCookies {
    private final Runnable flush;

    SessionCookies(Runnable flush) {
        this.flush = flush;
    }

    void onPageFinished(String server, String url) {
        // SignOutButton redirects here after the server expires the session cookie.
        if (server != null && (server + "/login?signedOut=1").equals(url)) flush.run();
    }

    void onStop() {
        // The app can go into the background before the redirect finishes.
        flush.run();
    }
}
