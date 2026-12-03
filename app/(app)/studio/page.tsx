import { getContext } from "@/lib/context";
import { supabaseServer } from "@/lib/supabase/server";
import { Studio, type SavedDraft } from "@/components/Studio";

// One AI generation per request; long pieces can take a while.
export const maxDuration = 60;

export default async function StudioPage() {
  const ctx = await getContext();
  const head = <div className="head"><div><h1>Studio</h1><p>Posts, emails, texts, ads and blog drafts in your brand voice</p></div></div>;
  if (!ctx.canWrite) return <>{head}<div className="card empty"><strong>The studio is for the team.</strong>Ask your opteva contact if you need content prepared.</div></>;
  const sb = await supabaseServer();
  const loc = ctx.current!.id;
  const [drafts, brand] = await Promise.all([
    sb.from("crm_content").select("id, kind, title, brief, pieces, updated_at").eq("location_id", loc).order("updated_at", { ascending: false }).limit(50),
    sb.from("brand_profiles").select("id").eq("location_id", loc).limit(1).maybeSingle(),
  ]);
  return <>{head}<Studio business={ctx.current!.name} hasBrand={!!brand.data} drafts={(drafts.data ?? []) as SavedDraft[]} /></>;
}
