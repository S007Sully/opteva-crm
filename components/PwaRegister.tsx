"use client";
import { useEffect, useState } from "react";

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

// Registers the service worker and offers "Install app" (Chrome/Edge/Android) or the Add to Home Screen hint (iPhone).
export function PwaRegister() {
  const [evt, setEvt] = useState<InstallEvent | null>(null);
  const [iosHint, setIosHint] = useState(false);

  useEffect(() => {
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
    const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone;
    if (standalone || localStorage.getItem("pwa-dismissed")) return;
    const onPrompt = (e: Event) => { e.preventDefault(); setEvt(e as InstallEvent); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    const ua = navigator.userAgent;
    if (/iPhone|iPad|iPod/.test(ua) && /Safari/.test(ua) && !/CriOS|FxiOS/.test(ua)) setIosHint(true);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  const dismiss = () => { localStorage.setItem("pwa-dismissed", "1"); setEvt(null); setIosHint(false); };
  if (!evt && !iosHint) return null;
  return (
    <div className="pwa-bar" role="dialog" aria-label="Install opteva">
      <span>{evt ? "Install opteva as an app on this device." : "Install opteva: tap Share, then Add to Home Screen."}</span>
      {evt && <button className="btn" onClick={async () => { await evt.prompt(); await evt.userChoice; dismiss(); }}>Install</button>}
      <button className="pwa-x" onClick={dismiss} aria-label="Dismiss">×</button>
    </div>
  );
}
