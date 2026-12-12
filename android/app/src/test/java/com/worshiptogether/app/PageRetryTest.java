package com.worshiptogether.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class PageRetryTest {
    private static final String SERVER = "http://localhost:4000";
    private static final String PAGE = SERVER + "/dashboard/songs?week=next";

    @Test
    public void retriesNetworkOutagesAndServerErrors() {
        assertTrue(PageRetry.allowed(SERVER, PAGE, true, "GET", 0));
        assertTrue(PageRetry.allowed(SERVER, PAGE, true, "GET", 503));
        assertTrue(PageRetry.allowed("https://team.example", "https://team.example/live/1", true, "GET", 500));
    }

    @Test
    public void doesNotInterruptOtherResourcesOrReplayWrites() {
        assertFalse(PageRetry.allowed(SERVER, PAGE, false, "GET", 0));
        assertFalse(PageRetry.allowed(SERVER, PAGE, false, "GET", 502));
        assertFalse(PageRetry.allowed(SERVER, PAGE, true, "POST", 503));
        assertFalse(PageRetry.allowed(SERVER, PAGE, true, "PUT", 0));
    }

    @Test
    public void preservesApplicationErrors() {
        assertFalse(PageRetry.allowed(SERVER, PAGE, true, "GET", 401));
        assertFalse(PageRetry.allowed(SERVER, PAGE, true, "GET", 404));
        assertFalse(PageRetry.allowed(SERVER, PAGE, true, "GET", 429));
    }

    @Test
    public void onlyReopensTheConfiguredOrigin() {
        assertFalse(PageRetry.allowed(SERVER, "https://localhost:4000/", true, "GET", 0));
        assertFalse(PageRetry.allowed(SERVER, "http://localhost:4001/", true, "GET", 0));
        assertFalse(PageRetry.allowed(SERVER, "http://localhost:4000@other.example/", true, "GET", 0));
        assertFalse(PageRetry.allowed(SERVER, "https://other.example/", true, "GET", 0));
        assertFalse(PageRetry.allowed(SERVER, "data:text/plain,test", true, "GET", 0));
        assertFalse(PageRetry.allowed(SERVER, "invalid URL", true, "GET", 0));
        assertFalse(PageRetry.allowed(null, PAGE, true, "GET", 0));
    }
}
