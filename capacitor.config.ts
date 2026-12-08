import type { CapacitorConfig } from "@capacitor/cli";

const serverUrl = process.env.CAPACITOR_SERVER_URL?.trim();
const isHttpServer = Boolean(serverUrl && serverUrl.startsWith("http://"));

const config: CapacitorConfig = {
  appId: "com.worshiptogether.app",
  appName: "Worship Together",
  webDir: "mobile-www",
  backgroundColor: "#FFFFFF",
  server: serverUrl
    ? {
        url: serverUrl,
        cleartext: isHttpServer,
        errorPath: "index.html",
      }
    : undefined,
  android: {
    allowMixedContent: isHttpServer,
    captureInput: true,
    webContentsDebuggingEnabled: process.env.NODE_ENV !== "production",
  },
};

export default config;
