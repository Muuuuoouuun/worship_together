package com.worshiptogether.app;

import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private String pendingDeepLink = null;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        boolean systemDark =
            (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                == Configuration.UI_MODE_NIGHT_YES;
        applySystemBars(systemDark);

        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView != null) {
            webView.addJavascriptInterface(new WorshipNativeBridge(), "WorshipNative");
        }

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView currentWebView = getBridge() != null ? getBridge().getWebView() : null;
                if (currentWebView != null && currentWebView.canGoBack()) {
                    currentWebView.goBack();
                    return;
                }
                setEnabled(false);
                getOnBackPressedDispatcher().onBackPressed();
                setEnabled(true);
            }
        });

        captureDeepLink(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        captureDeepLink(intent);
        flushPendingDeepLink();
    }

    @Override
    public void onResume() {
        super.onResume();
        dispatchWebEvent("worship:native-resume");
        flushPendingDeepLink();
    }

    private void captureDeepLink(Intent intent) {
        if (intent == null) return;
        Uri data = intent.getData();
        if (data != null && Intent.ACTION_VIEW.equals(intent.getAction())) {
            pendingDeepLink = data.toString();
        }
    }

    private void flushPendingDeepLink() {
        final String targetUrl = pendingDeepLink;
        if (targetUrl == null) return;
        final WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView == null) return;
        pendingDeepLink = null;
        final String quoted = JSONObject.quote(targetUrl);
        webView.post(() -> webView.evaluateJavascript(
            "window.__worshipHandleDeepLink ? window.__worshipHandleDeepLink(" + quoted + ") : window.dispatchEvent(new CustomEvent('worship:native-deeplink', { detail: { url: " + quoted + " } }));",
            null
        ));
    }

    private void dispatchWebEvent(String eventName) {
        final WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView == null) return;
        final String quoted = JSONObject.quote(eventName);
        webView.post(() -> webView.evaluateJavascript(
            "window.dispatchEvent(new Event(" + quoted + "));",
            null
        ));
    }

    private void applySystemBars(boolean dark) {
        Window window = getWindow();
        if (window == null) return;
        WindowInsetsControllerCompat controller =
            WindowCompat.getInsetsController(window, window.getDecorView());
        if (controller != null) {
            controller.setAppearanceLightStatusBars(!dark);
            controller.setAppearanceLightNavigationBars(!dark);
        }
        int bgColor = dark ? Color.parseColor("#121212") : Color.parseColor("#FFFFFF");
        window.getDecorView().setBackgroundColor(bgColor);
    }

    private class WorshipNativeBridge {
        @JavascriptInterface
        public void setTheme(String theme) {
            final boolean dark = "dark".equals(theme);
            runOnUiThread(() -> applySystemBars(dark));
        }
    }
}
