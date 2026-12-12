package com.worshiptogether.app;

/** Persist WebView cookie changes before Android can stop the app. Never read or clear other cookies. */
final class SessionCookies {
    private final Runnable flush;

    SessionCookies(Runnable flush) {
        this.flush = flush;
    }

    void onPageFinished(String server, String url) {
        // Sign-in, registration and sign-out can each redirect to a different app document.
        if (WebViewOrigin.matches(server, url)) flush.run();
    }

    void onStop() {
        // The app can go into the background before the redirect finishes.
        flush.run();
    }
}
