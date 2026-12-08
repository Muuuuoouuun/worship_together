"use client";

import { useEffect } from "react";
import MobileAppBridge from "@/components/app/MobileAppBridge";
import PwaInstallPrompt from "@/components/ui/PwaInstallPrompt";

export default function PwaProvider() {
  useEffect(() => {
    const shouldRegister =
      process.env.NODE_ENV === "production" ||
      process.env.NEXT_PUBLIC_ENABLE_SERVICE_WORKER === "true";

    if (!shouldRegister || !("serviceWorker" in navigator)) {
      return;
    }

    let registration: ServiceWorkerRegistration | null = null;

    const registerServiceWorker = () => {
      navigator.serviceWorker
        .register("/sw.js", { scope: "/" })
        .then((reg) => {
          registration = reg;
        })
        .catch((error) => {
          console.warn("Service worker registration failed:", error);
        });
    };

    const checkForUpdate = () => {
      if (document.visibilityState === "visible") {
        void registration?.update().catch(() => {});
      }
    };

    if (document.readyState === "complete") {
      registerServiceWorker();
    } else {
      window.addEventListener("load", registerServiceWorker, { once: true });
    }

    document.addEventListener("visibilitychange", checkForUpdate);
    window.addEventListener("online", checkForUpdate);

    return () => {
      window.removeEventListener("load", registerServiceWorker);
      document.removeEventListener("visibilitychange", checkForUpdate);
      window.removeEventListener("online", checkForUpdate);
    };
  }, []);

  return (
    <>
      <MobileAppBridge />
      <PwaInstallPrompt />
    </>
  );
}
