"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import PwaInstallPrompt from "@/components/ui/PwaInstallPrompt";
import { canPrepareGuestPage, OFFLINE_OWNER_KEY, syncOfflineCacheOwner } from "@/lib/offlineCache";

// 처음 워커가 활성화되거나 Next 링크로 이동하면 워커가 문서 요청을 보지 못합니다.
// 로그인하지 않은 경우에만 현재 화면을 요청합니다. 경로와 HTML은 워커에서 다시 확인합니다.
async function prepareGuestPage(guest: Promise<boolean> | null, includeAssets: boolean) {
  const url = location.href;
  if (!guest) return;
  const anonymous = await guest;
  const controller = navigator.serviceWorker.controller;
  if (!controller || location.href !== url) return;
  const markedGuest = Boolean(document.querySelector('main[data-wt-offline="guest"]'));
  if (!canPrepareGuestPage(anonymous, location.pathname, markedGuest, navigator)) return;
  const assets = includeAssets ? performance.getEntriesByType("resource")
    .map(entry => entry.name).filter(name => name.startsWith(location.origin + "/_next/static/")) : [];
  try {
    controller.postMessage({ type: "prepare-guest-page", url, assets });
  } catch { /* 업데이트 중 워커가 바뀌면 다음 방문에 다시 준비합니다. */ }
}

export default function PwaProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const previousPath = useRef(pathname);
  const guest = useRef<Promise<boolean> | null>(null);

  useEffect(() => {
    const shouldRegister =
      process.env.NODE_ENV === "production" ||
      process.env.NEXT_PUBLIC_ENABLE_SERVICE_WORKER === "true";

    if (!shouldRegister || !("serviceWorker" in navigator)) {
      return;
    }

    let signedInUser: string | null | undefined;
    let checkId = 0;
    const refreshIfChanged = (next: string | null) => {
      if (!signedInUser || signedInUser === next) return false;
      signedInUser = null;
      checkId++;
      location.reload();
      return true;
    };
    const checkOwner = () => {
      const id = ++checkId;
      guest.current = fetch("/api/me/offline-owner", { cache: "no-store", credentials: "same-origin" })
        .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
        .then(async ({ owner: userId }: { owner: unknown }) => {
          if (userId !== null && (typeof userId !== "string" || !userId)) return false;
          if (id !== checkId || refreshIfChanged(userId)) return false;
          signedInUser = userId;
          await syncOfflineCacheOwner(userId);
          return id === checkId && userId === null;
        })
        .catch(() => false);
    };
    const registerServiceWorker = () => {
      // 보관본에서 시작한 경우 연결이 돌아오면 등록 · 계정 확인을 다시 시도합니다.
      if (!navigator.onLine) return;
      navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).catch((error) => {
        console.warn("Service worker registration failed:", error);
      });
      checkOwner();
    };

    // 다른 탭에서 로그아웃한 뒤나 뒤로 가기로 돌아왔을 때 이전 팀 화면이 남지 않게 합니다.
    const onOwnerChange = (event: StorageEvent) => {
      if (event.key !== OFFLINE_OWNER_KEY && event.key !== null) return;
      // 첫 확인이 끝나기 전에 사람이 바뀌면 이전 응답을 무시하고 화면부터 다시 받습니다.
      if (signedInUser === undefined && event.oldValue === null && event.key !== null) return;
      checkId++;
      guest.current = null;
      if (signedInUser === undefined) location.reload();
      else refreshIfChanged(event.newValue);
    };
    const onRestore = (event: PageTransitionEvent) => {
      if (!event.persisted || !signedInUser) return;
      try {
        if (refreshIfChanged(localStorage.getItem(OFFLINE_OWNER_KEY))) return;
      } catch { /* 저장소를 차단한 경우 서버에 확인합니다. */ }
      if (navigator.onLine) checkOwner();
    };

    const onControllerChange = () => void prepareGuestPage(guest.current, true);
    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
    window.addEventListener("online", registerServiceWorker);
    window.addEventListener("storage", onOwnerChange);
    window.addEventListener("pageshow", onRestore);
    if (document.readyState === "complete") {
      registerServiceWorker();
    } else {
      window.addEventListener("load", registerServiceWorker, { once: true });
    }

    return () => {
      checkId++;
      window.removeEventListener("load", registerServiceWorker);
      window.removeEventListener("online", registerServiceWorker);
      window.removeEventListener("storage", onOwnerChange);
      window.removeEventListener("pageshow", onRestore);
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
    };
  }, []);

  useEffect(() => {
    if (previousPath.current === pathname) return;
    previousPath.current = pathname;
    void prepareGuestPage(guest.current, false);
  }, [pathname]);

  return <PwaInstallPrompt>{children}</PwaInstallPrompt>;
}

