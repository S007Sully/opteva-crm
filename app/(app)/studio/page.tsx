import Link from "next/link";
import { getContext } from "@/lib/context";
import { supabaseServer } from "@/lib/supabase/server";
import { Studio, type SavedDraft } from "@/components/Studio";
import { StudioFrame } from "@/components/StudioFrame";

// One AI generation per request; long pieces can take a while.
export const maxDuration = 60;

export default async function StudioPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const ctx = await getContext();
  const copy = (await searchParams).tab === "copy";
  if (!ctx.canWrite) return (
    <>
      <div className="head"><div><h1>Studio</h1><p>Content for your business</p></div></div>
      <div className="card empty"><strong>The studio is for the team.</strong>Ask your opteva contact if you need content prepared.</div>
    </>
  );
  const head = (
    <div className="head">
      <div><h1>Studio</h1><p>{copy ? "Emails, texts, ads and posts in your brand voice" : "Your Opteva content studio: create, check, schedule and publish"}</p></div>
      <nav className="row" aria-label="Studio sections">
        <Link href="/studio" className={`btn btn-sm ${copy ? "btn-ghost" : "btn-primary"}`} aria-current={copy ? undefined : "page"}>Content studio</Link>
        <Link href="/studio?tab=copy" className={`btn btn-sm ${copy ? "btn-primary" : "btn-ghost"}`} aria-current={copy ? "page" : undefined}>Quick copy</Link>
      </nav>
    </div>
  );
  if (!copy) return <>{head}<StudioFrame /></>;
  const sb = await supabaseServer();
  const loc = ctx.current!.id;
  const [drafts, brand] = await Promise.all([
    sb.from("crm_content").select("id, kind, title, brief, pieces, updated_at").eq("location_id", loc).order("updated_at", { ascending: false }).limit(50),
    sb.from("brand_profiles").select("id").eq("location_id", loc).limit(1).maybeSingle(),
  ]);
  return <>{head}<Studio business={ctx.current!.name} hasBrand={!!brand.data} drafts={(drafts.data ?? []) as SavedDraft[]} /></>;
}
