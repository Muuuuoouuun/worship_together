package com.worshiptogether.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import com.getcapacitor.CapConfig;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class ShellTest {
    private final Context app = InstrumentationRegistry.getInstrumentation().getTargetContext();

    @Test
    public void launchesTheWorshipActivity() {
        assertEquals("com.worshiptogether.app", app.getPackageName());
        Intent launch = app.getPackageManager().getLaunchIntentForPackage(app.getPackageName());
        assertNotNull(launch);
        assertEquals(MainActivity.class.getName(), launch.getComponent().getClassName());
    }

    @Test
    public void packagesTheConfiguredServerAndTransport() {
        CapConfig config = CapConfig.loadDefault(app);
        String server = config.getServerUrl();
        assertNotNull("Set CAPACITOR_SERVER_URL before syncing Android", server);
        assertTrue(server.startsWith("http://") || server.startsWith("https://"));
        assertEquals(server.startsWith("http://"), config.isMixedContentAllowed());
        String expected = InstrumentationRegistry.getArguments().getString("expectedServer");
        if (expected != null) assertEquals(expected, server);
    }

    @Test
    public void resolvesOnlyConfiguredAppLinks() {
        String host = app.getString(R.string.app_link_host);
        for (String path : new String[] {"/invite/id", "/dashboard", "/session/id", "/live/id", "/auth/app-return"}) {
            assertTrue(path, opensInApp("https://" + host + path));
        }
        assertFalse(opensInApp("http://" + host + "/dashboard"));
        assertFalse(opensInApp("https://" + host + "/api/auth/signout"));
        assertFalse(opensInApp("https://unrelated.invalid/dashboard"));
    }

    private boolean opensInApp(String url) {
        Intent link = new Intent(Intent.ACTION_VIEW, Uri.parse(url))
            .addCategory(Intent.CATEGORY_BROWSABLE)
            .setPackage(app.getPackageName());
        return !app.getPackageManager().queryIntentActivities(link, PackageManager.MATCH_DEFAULT_ONLY).isEmpty();
    }
}
