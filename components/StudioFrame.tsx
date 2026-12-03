"use client";
import { useEffect, useState } from "react";
import { studioLink } from "@/lib/studio";

const ORIGIN = (process.env.NEXT_PUBLIC_STUDIO_URL ?? "https://clients.opteva.ai").replace(/\/+$/, "");

/** The Opteva content studio, running inside the CRM with the same login. */
export function StudioFrame() {
  const [src, setSrc] = useState<string | null>(null);
  const [signedIn, setSignedIn] = useState(true);

  useEffect(() => {
    // The studio asks its parent for a GoHighLevel identity when framed. We are not GoHighLevel,
    // so answer "none" straight away and it moves on to the session we handed it.
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== ORIGIN || e.data?.message !== "REQUEST_USER_DATA") return;
      (e.source as Window | null)?.postMessage({ message: "REQUEST_USER_DATA_RESPONSE", payload: null }, ORIGIN);
    };
    window.addEventListener("message", onMessage);
    let live = true;
    studioLink().then((r) => { if (live) { setSrc(r.url); setSignedIn(r.signedIn); } }, () => { if (live) { setSrc(`${ORIGIN}/?embed=1`); setSignedIn(false); } });
    return () => { live = false; window.removeEventListener("message", onMessage); };
  }, []);

  return (
    <div className="studio-frame">
      {!signedIn && <div className="notice" role="status">Could not sign you in automatically. Log in below with your Opteva email and password.</div>}
      {src
        ? <iframe src={src} title="Opteva content studio" allow="clipboard-write; clipboard-read; camera; microphone; fullscreen" />
        : <div className="card empty" role="status"><strong>Opening your studio…</strong></div>}
      <a className="small muted" href={ORIGIN} target="_blank" rel="noreferrer">Open the studio in its own tab</a>
    </div>
  );
}
