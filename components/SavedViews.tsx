"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

type View = { name: string; query: string };
const MAX = 12;

/** Saved filters. Kept on this device (localStorage), so no setup is needed. "Save this view" stores the current filters under a name. */
export function SavedViews({ path }: { path: string }) {
  const key = `crm-views:${path}`;
  const current = useSearchParams().toString().replace(/(^|&)new=1(&|$)/, "$2");
  const [views, setViews] = useState<View[]>([]);
  useEffect(() => { try { setViews(JSON.parse(localStorage.getItem(key) ?? "[]")); } catch { setViews([]); } }, [key]);
  const persist = (v: View[]) => { setViews(v); try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage full or blocked */ } };
  const save = () => {
    const name = window.prompt("Name this view", "")?.trim().slice(0, 30);
    if (!name) return;
    persist([...views.filter((v) => v.name.toLowerCase() !== name.toLowerCase()), { name, query: current }].slice(-MAX));
  };
  if (!views.length && !current) return null;
  return (
    <div className="row" style={{ marginBottom: 10, flexWrap: "wrap", gap: 6 }} aria-label="Saved views">
      {views.map((v) => (
        <span key={v.name} className={`tag ${v.query === current ? "on" : ""}`} style={{ display: "inline-flex", gap: 6 }}>
          <Link href={`${path}${v.query ? `?${v.query}` : ""}`} style={{ color: "inherit" }}>{v.name}</Link>
          <button type="button" aria-label={`Remove ${v.name}`} onClick={() => persist(views.filter((x) => x.name !== v.name))} style={{ all: "unset", cursor: "pointer", opacity: 0.6 }}>×</button>
        </span>
      ))}
      {current && !views.some((v) => v.query === current) && <button type="button" className="btn btn-ghost btn-sm" onClick={save}>★ Save this view</button>}
    </div>
  );
}
