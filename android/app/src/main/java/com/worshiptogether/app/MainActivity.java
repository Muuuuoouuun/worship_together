package com.worshiptogether.app;

import android.os.Bundle;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import androidx.appcompat.app.AlertDialog;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

public class MainActivity extends BridgeActivity {
    private AlertDialog connectionDialog;
    private final SessionCookies sessionCookies = new SessionCookies(() -> CookieManager.getInstance().flush());

    @Override
    public void onCreate(Bundle savedInstanceState) {
        SplashScreen.installSplashScreen(this);
        super.onCreate(savedInstanceState);
    }

    @Override
    protected void load() {
        super.load();
        bridge.setWebViewClient(new BridgeWebViewClient(bridge) {
            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                sessionCookies.onPageFinished(bridge.getServerUrl(), url);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                super.onReceivedError(view, request, error);
                offerRetry(view, request, 0);
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                super.onReceivedHttpError(view, request, response);
                offerRetry(view, request, response.getStatusCode());
            }
        });
    }

    private void offerRetry(WebView view, WebResourceRequest request, int status) {
        if (isFinishing() || isDestroyed() || connectionDialog != null) return;
        String target = request.getUrl().toString();
        if (!PageRetry.allowed(bridge.getServerUrl(), target, request.isForMainFrame(), request.getMethod(), status)) return;

        // Keep the failed URL (which can contain an invite) off the system error page.
        view.setVisibility(View.INVISIBLE);
        boolean usb = "http://localhost:4000".equals(bridge.getServerUrl());
        connectionDialog = new AlertDialog.Builder(this)
            .setTitle(R.string.connection_failed)
            .setMessage(usb ? R.string.usb_connection_help : R.string.connection_help)
            .setPositiveButton(R.string.connection_retry, (dialog, which) -> {
                connectionDialog = null;
                view.setVisibility(View.VISIBLE);
                view.loadUrl(target);
            })
            .setNegativeButton(R.string.close_app, (dialog, which) -> finish())
            .setOnCancelListener(dialog -> finish())
            .show();
    }

    @Override
    public void onStop() {
        super.onStop();
        sessionCookies.onStop();
    }

    @Override
    public void onDestroy() {
        if (connectionDialog != null) connectionDialog.dismiss();
        super.onDestroy();
    }
}
