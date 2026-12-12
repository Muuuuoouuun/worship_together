import type { CapacitorConfig } from "@capacitor/cli";

function serverOrigin(value: string | undefined) {
  if (!value?.trim()) return undefined;
  const url = new URL(value.trim());
  // Capacitor는 이 값을 WebView 브리지의 허용 원점으로도 사용합니다.
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash) {
    throw new Error("CAPACITOR_SERVER_URL에는 경로·인증 정보가 없는 http(s) 원점을 입력하세요.");
  }
  return url.origin;
}

const serverUrl = serverOrigin(process.env.CAPACITOR_SERVER_URL);
// 에뮬레이터 · 개발용 http 서버일 때만 평문 통신과 혼합 콘텐츠를 허용합니다. https 서버는 둘 다 막습니다.
const insecureServer = serverUrl?.startsWith("http://") ?? false;

const config: CapacitorConfig = {
  appId: "com.worshiptogether.app",
  appName: "Worship Together",
  webDir: "mobile-www",
  backgroundColor: "#FFFFFF",
  server: serverUrl
    ? {
        url: serverUrl,
        cleartext: insecureServer,
      }
    : undefined,
  android: {
    allowMixedContent: insecureServer,
    captureInput: true,
    // WebView 디버깅은 Capacitor가 Android 빌드의 FLAG_DEBUGGABLE로 결정합니다.
  },
  // iOS 는 ATS(ios/App/App/Info.plist 의 NSAllowsLocalNetworking)가 localhost · LAN 개발 서버만 http 로 허용합니다.
  // Safari 웹 검사기는 Debug 빌드에서만 켜집니다(Capacitor 기본값).
  ios: {
    // 웹 앱이 viewport-fit=cover 와 env(safe-area-inset-*)로 안전 영역을 직접 처리합니다. (Capacitor 기본값과 같지만 명시)
    contentInset: "never",
    // 콘티 · 무대 화면에서 길게 눌러도 링크 미리보기가 뜨지 않게 합니다.
    allowsLinkPreview: false,
  },
};

export default config;
