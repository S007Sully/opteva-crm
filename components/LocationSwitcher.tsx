"use client";
import { useRouter } from "next/navigation";
import type { Loc } from "@/lib/context";

export function LocationSwitcher({ locations, current }: { locations: Loc[]; current: string | null }) {
  const router = useRouter();
  if (locations.length < 2) return locations[0] ? <div className="who">{locations[0].name}</div> : null;
  return (
    <select aria-label="Business" value={current ?? ""} onChange={(e) => {
      document.cookie = `crm_loc=${e.target.value}; path=/; max-age=31536000; samesite=lax`;
      router.refresh();
    }}>
      {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
    </select>
  );
}
