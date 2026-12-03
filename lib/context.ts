import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { supabaseServer } from "./supabase/server";

export type Loc = { id: string; agency_id: string; name: string };
export type Ctx = {
  userId: string; email: string;
  locations: Loc[]; current: Loc | null;
  isClient: boolean; canWrite: boolean;
};

/** Who is signed in, which locations they can see, and which one is active. */
export const getContext = cache(async (): Promise<Ctx> => {
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) redirect("/login");

  const { data: locs } = await sb.rpc("crm_my_locations");
  const rows = (locs ?? []) as { id: string; agency_id: string; name: string | null; is_client: boolean }[];
  // CRM_VISIBLE_LOCATION_IDS (comma separated) narrows the CRM to those businesses. Empty means all.
  // This trims what the app shows; row level security still decides what a user may read.
  const only = (process.env.CRM_VISIBLE_LOCATION_IDS ?? "").split(",").map((v) => v.trim()).filter(Boolean);
  const locations: Loc[] = rows.filter((l) => !only.length || only.includes(l.id))
    .map((l) => ({ id: l.id, agency_id: l.agency_id, name: l.name ?? "Untitled" }));

  const store = await cookies();
  const wanted = store.get("crm_loc")?.value;
  // Until the user picks a business, open on CRM_DEFAULT_LOCATION_ID if they can see it.
  const preferred = process.env.CRM_DEFAULT_LOCATION_ID;
  const current = locations.find((l) => l.id === wanted) ?? locations.find((l) => l.id === preferred) ?? locations[0] ?? null;

  const isClient = !!current && !!rows.find((l) => l.id === current.id)?.is_client;
  return { userId: user.id, email: user.email ?? "", locations, current, isClient, canWrite: !!current && !isClient };
});

export const money = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n || 0);

export const fullName = (c: { first_name?: string | null; last_name?: string | null; email?: string | null }) =>
  [c.first_name, c.last_name].filter(Boolean).join(" ") || c.email || "Unnamed contact";

export function ago(iso?: string | null) {
  if (!iso) return "never";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
