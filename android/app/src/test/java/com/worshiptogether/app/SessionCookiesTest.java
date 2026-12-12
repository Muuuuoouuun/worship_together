package com.worshiptogether.app;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class SessionCookiesTest {
    private static final String SERVER = "http://localhost:4000";
    private int flushes;
    private final SessionCookies cookies = new SessionCookies(() -> flushes++);

    @Test
    public void persistsSignOutBeforeTheAppIsClosed() {
        cookies.onPageFinished(SERVER, SERVER + "/login?signedOut=1");
        assertEquals(1, flushes);
    }

    @Test
    public void doesNotFlushOnOrdinaryNavigations() {
        cookies.onPageFinished(SERVER, SERVER + "/dashboard");
        cookies.onPageFinished(SERVER, SERVER + "/login");
        cookies.onPageFinished(SERVER, SERVER + "/login?signedOut=0");
        cookies.onPageFinished(SERVER, "https://other.example/login?signedOut=1");
        cookies.onPageFinished(null, null);
        assertEquals(0, flushes);
    }

    @Test
    public void persistsPendingChangesIfBackgroundedBeforeRedirect() {
        cookies.onStop();
        assertEquals(1, flushes);
    }
}
