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
    public void persistsLoginAndRegistrationBeforeAQuickRestart() {
        cookies.onPageFinished(SERVER, SERVER + "/welcome");
        assertEquals(1, flushes);
        cookies.onPageFinished(SERVER, SERVER + "/dashboard");
        assertEquals(2, flushes);
        cookies.onPageFinished("https://team.example", "https://team.example/live/id?team=1");
        assertEquals(3, flushes);
    }

    @Test
    public void ignoresUnrelatedOriginsAndInvalidPages() {
        cookies.onPageFinished(SERVER, "https://other.example/login?signedOut=1");
        cookies.onPageFinished(SERVER, "http://localhost:4001/dashboard");
        cookies.onPageFinished(SERVER, "https://localhost:4000/dashboard");
        cookies.onPageFinished(SERVER, "http://localhost:4000@other.example/");
        cookies.onPageFinished(SERVER, "about:blank");
        cookies.onPageFinished(SERVER, "not a URL");
        cookies.onPageFinished(SERVER, null);
        cookies.onPageFinished(null, null);
        assertEquals(0, flushes);
    }

    @Test
    public void persistsPendingChangesIfBackgroundedBeforeRedirect() {
        cookies.onStop();
        assertEquals(1, flushes);
    }
}
