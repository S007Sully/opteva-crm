"use client";
import { useEffect, useState } from "react";

/** Says so when the device loses its connection, and again when it is back. Nothing is saved while offline, so people should know. */
export function OfflineBanner() {
  const [online, setOnline] = useState(true);
  const [back, setBack] = useState(false);
  useEffect(() => {
    setOnline(navigator.onLine);
    let t: ReturnType<typeof setTimeout> | undefined;
    const up = () => { setOnline(true); setBack(true); t = setTimeout(() => setBack(false), 3000); };
    const down = () => { setOnline(false); setBack(false); };
    window.addEventListener("online", up); window.addEventListener("offline", down);
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down); if (t) clearTimeout(t); };
  }, []);
  if (online && !back) return null;
  return <div role="status" aria-live="polite" className={`conn ${online ? "ok" : "off"}`}>{online ? "Back online." : "You are offline. Changes will not save until you reconnect."}</div>;
}
