import Link from "next/link";
import { brand as wl } from "@/lib/brand";
import { getContext } from "@/lib/context";
import { supabaseServer } from "@/lib/supabase/server";
import { Studio, type SavedDraft } from "@/components/Studio";
import { StudioFrame } from "@/components/StudioFrame";
import { Campaigns, type CampaignRow } from "@/components/SendPiece";
import { ghlStatus } from "@/lib/ghl";

// One AI generation per request; long pieces can take a while.
export const maxDuration = 60;

export default async function StudioPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const ctx = await getContext();
  const copy = (await searchParams).tab === "copy";
  if (!ctx.canWrite) return (
    <>
      <div className="head"><div><h1>Studio</h1><p>Content for your business</p></div></div>
      <div className="card empty"><strong>The studio is for the team.</strong>Ask {wl.support} if you need content prepared.</div>
    </>
  );
  const head = (
    <div className="head">
      <div><h1>Studio</h1><p>{copy ? "Emails, texts, ads and posts in your brand voice" : "Your content studio: create, check, schedule and publish"}</p></div>
      <nav className="row" aria-label="Studio sections">
        <Link href="/studio" className={`btn btn-sm ${copy ? "btn-ghost" : "btn-primary"}`} aria-current={copy ? undefined : "page"}>Content studio</Link>
        <Link href="/studio?tab=copy" className={`btn btn-sm ${copy ? "btn-primary" : "btn-ghost"}`} aria-current={copy ? "page" : undefined}>Writer</Link>
      </nav>
    </div>
  );
  if (!copy) return <>{head}<StudioFrame /></>;
  const sb = await supabaseServer();
  const loc = ctx.current!.id;
  const [drafts, brand, tagRows, campaigns, status] = await Promise.all([
    sb.from("crm_content").select("id, kind, title, brief, pieces, updated_at").eq("location_id", loc).order("updated_at", { ascending: false }).limit(50),
    sb.from("brand_profiles").select("id").eq("location_id", loc).limit(1).maybeSingle(),
    sb.from("crm_contacts").select("tags").eq("location_id", loc).neq("tags", "{}").limit(5000),
    sb.from("crm_campaigns").select("id, name, channel, status, note, scheduled_at, total, sent, failed, created_at").eq("location_id", loc).order("created_at", { ascending: false }).limit(10),
    ghlStatus(loc),
  ]);
  const tags = [...new Set((tagRows.data ?? []).flatMap((r) => (r.tags as string[] | null) ?? []))].sort((a, b) => a.localeCompare(b)).slice(0, 200);
  return <>{head}
    <Studio business={ctx.current!.name} hasBrand={!!brand.data} drafts={(drafts.data ?? []) as SavedDraft[]} tags={tags} ghl={{ ready: status.state === "ready", detail: status.detail }} />
    <Campaigns rows={(campaigns.data ?? []) as CampaignRow[]} />
  </>;
}
