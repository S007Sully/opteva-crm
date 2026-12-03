"use client";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Assistant } from "./Assistant";
import { IconSpark } from "./Icons";

/** Ask AI, available on every page. The conversation survives moving between pages. */
export function AskAi({ business, canWrite }: { business: string; canWrite: boolean }) {
  const [open, setOpen] = useState(false);
  const path = usePathname();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const contactId = path.match(/^\/contacts\/([0-9a-f-]{36})$/i)?.[1] ?? null;

  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); button.current?.focus(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  // The Assistant page is the full-size version of the same thing.
  if (path.startsWith("/assistant")) return null;
  return (
    <>
      <button ref={button} className="askai-fab" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls="askai-panel">
        <IconSpark /> Ask AI
      </button>
      <aside id="askai-panel" ref={panel} className="askai-panel" aria-label="Ask AI" hidden={!open}>
        <div className="askai-head">
          <strong><IconSpark /> Ask AI</strong>
          <button className="btn btn-ghost btn-sm" onClick={() => { setOpen(false); button.current?.focus(); }}>Close</button>
        </div>
        {contactId && <div className="small muted" style={{ padding: "0 16px 8px" }}>Looking at the contact on this page.</div>}
        <Assistant business={business} canWrite={canWrite} contactId={contactId} compact />
      </aside>
    </>
  );
}
