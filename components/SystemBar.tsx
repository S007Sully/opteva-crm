"use client";
import { brand } from "@/lib/brand";
import { useEffect, useState } from "react";

type InstallEvent = Event & { prompt: () => Promise<void> };

/** Offline notice and the install prompt from the design. Only shows when there is something to say. */
export function SystemBar() {
  const [online, setOnline] = useState(true);
  const [install, setInstall] = useState<InstallEvent | null>(null);
  const [hidden, setHidden] = useState(true);

  useEffect(() => {
    setOnline(navigator.onLine);
    setHidden(localStorage.getItem("crm-install-dismissed") === "1");
    const on = () => setOnline(true), off = () => setOnline(false);
    const ready = (e: Event) => { e.preventDefault(); setInstall(e as InstallEvent); };
    window.addEventListener("online", on); window.addEventListener("offline", off); window.addEventListener("beforeinstallprompt", ready);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); window.removeEventListener("beforeinstallprompt", ready); };
  }, []);

  return (
    <>
      {!online && (
        <div className="sysbar" role="status">
          <span>You’re offline. What’s on screen is still here; new messages and updates sync when you’re back.</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => location.reload()}>Try again</button>
        </div>
      )}
      {install && !hidden && (
        <div className="installbar">
          <span>{`Install ${brand.name} for faster access`}</span>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => { void install.prompt(); setInstall(null); }}>Install</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => { localStorage.setItem("crm-install-dismissed", "1"); setHidden(true); }}>Not now</button>
        </div>
      )}
    </>
  );
}
