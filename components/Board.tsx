"use client";
import Link from "next/link";
import { useOptimistic, useState, useTransition } from "react";
import { moveDeal } from "@/lib/actions";

export type Stage = { id: string; name: string; color: string | null };
export type Deal = { id: string; title: string; value: number; stage_id: string | null; contact: { id: string; name: string } | null };

const money = (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n || 0);

export function Board({ stages, deals, canWrite }: { stages: Stage[]; deals: Deal[]; canWrite: boolean }) {
  const [, start] = useTransition();
  const [over, setOver] = useState<string | null>(null);
  const [items, move] = useOptimistic(deals, (state, m: { id: string; stage: string }) =>
    state.map((d) => (d.id === m.id ? { ...d, stage_id: m.stage } : d)));

  const drop = (stage: string, id: string) => {
    setOver(null);
    if (!id || items.find((d) => d.id === id)?.stage_id === stage) return;
    start(async () => { move({ id, stage }); await moveDeal(id, stage); });
  };

  return (
    <div className="board">
      {stages.map((s) => {
        const col = items.filter((d) => d.stage_id === s.id);
        return (
          <section key={s.id} className={`col ${over === s.id ? "drop" : ""}`} aria-label={s.name}
            onDragOver={(e) => { if (canWrite) { e.preventDefault(); setOver(s.id); } }}
            onDragLeave={() => setOver((o) => (o === s.id ? null : o))}
            onDrop={(e) => { e.preventDefault(); drop(s.id, e.dataTransfer.getData("text/plain")); }}>
            <div className="col-head">
              <span><span className="swatch" style={{ background: s.color ?? "var(--teal)" }} />{s.name}</span>
              <span className="meta">{col.length}{col.some((d) => d.value > 0) ? ` · ${money(col.reduce((a, d) => a + d.value, 0))}` : ""}</span>
            </div>
            {col.map((d) => (
              <article key={d.id} className="deal" draggable={canWrite} onDragStart={(e) => e.dataTransfer.setData("text/plain", d.id)}>
                <span className="t">{d.title}</span>
                {d.value > 0 && <span className="v">{money(d.value)}</span>}
                {d.contact && <Link className="c" href={`/contacts/${d.contact.id}`}>{d.contact.name}</Link>}
                {canWrite && (
                  <select className="select small deal-move" aria-label={`Move ${d.title} to stage`} value={d.stage_id ?? ""} onChange={(e) => drop(e.target.value, d.id)} style={{ padding: "4px 8px" }}>
                    {stages.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                  </select>
                )}
              </article>
            ))}
            {!col.length && <p className="muted small" style={{ margin: "8px 4px" }}>No deals here.</p>}
          </section>
        );
      })}
    </div>
  );
}
