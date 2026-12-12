import Link from "next/link";
import { getContext } from "@/lib/context";
import { supabaseServer } from "@/lib/supabase/server";
import { Studio, type SavedDraft } from "@/components/Studio";
import { StudioFrame } from "@/components/StudioFrame";
import { Campaigns, type CampaignRow } from "@/components/SendPiece";
import { ghlStatus } from "@/lib/ghl";
import { VideoStudio, type VideoRow } from "@/components/VideoStudio";
import { ago } from "@/lib/context";
import { libraryCatalog } from "../../../motion/templates";

const TABS = [["", "Content studio"], ["copy", "Writer"], ["posts", "Posts"], ["videos", "Videos"]] as const;
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const pillFor: Record<string, string> = { pending: "today", done: "customer", failed: "overdue", dismissed: "lead", executing: "today", rendering: "today" };

// One AI generation per request; long pieces, and planning a video, can take a while.
export const maxDuration = 120;

export default async function StudioPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const ctx = await getContext();
  const tab = (await searchParams).tab ?? "";
  const copy = tab === "copy";
  if (!ctx.canWrite) return (
    <>
      <div className="head"><div><h1>Studio</h1><p>Content for your business</p></div></div>
      <div className="card empty"><strong>The studio is for the team.</strong>Ask your opteva contact if you need content prepared.</div>
    </>
  );
  const head = (
    <div className="head">
      <div><h1>Studio</h1><p>{copy ? "Emails, texts, ads and posts in your brand voice" : tab === "posts" ? "Every post your agents and team have drafted, scheduled or published" : tab === "videos" ? "Plan and render short videos in your brand" : "Your Opteva content studio: create, check, schedule and publish"}</p></div>
      <nav className="row" aria-label="Studio sections">
        {TABS.map(([k, l]) => <Link key={k} href={k ? `/studio?tab=${k}` : "/studio"} className={`btn btn-sm ${tab === k ? "btn-primary" : "btn-ghost"}`} aria-current={tab === k ? "page" : undefined}>{l}</Link>)}
      </nav>
    </div>
  );
  if (tab === "posts") {
    const sb = await supabaseServer();
    const { data } = await sb.from("crm_agent_actions").select("id, tool, input, status, result, created_at").eq("location_id", ctx.current!.id).in("tool", ["publish_post", "publish_video"]).order("created_at", { ascending: false }).limit(40);
    const posts = data ?? [];
    return <>{head}
      <div className="card">
        <h2><span>Posts</span><Link href="/agents">Create posts with the Social agent</Link></h2>
        {posts.length ? <div className="list">{posts.map((p) => {
          const i = p.input as { variants?: { platform: string; text: string }[]; schedule_at?: string; image_url?: string | null; poster_url?: string | null };
          const thumb = p.tool === "publish_video" ? i.poster_url : i.image_url;
          const label = p.status === "pending" ? "Needs approval" : p.status === "done" ? "Scheduled" : p.status === "dismissed" ? "Dismissed" : p.status === "failed" ? "Failed" : p.status === "rendering" ? "Rendering" : p.status;
          return (
            <div className="list-item" key={p.id}>
              {thumb ? <img src={thumb} alt="" width={44} height={p.tool === "publish_video" ? 78 : 44} style={{ objectFit: "cover", borderRadius: 6, flex: "none" }} /> : null}
              <div className="body">
                <strong style={{ textTransform: "capitalize" }}>{p.tool === "publish_video" ? "Video · " : ""}{(i.variants ?? []).map((v) => v.platform).join(", ") || "Post"}</strong>
                <p>{(i.variants?.[0]?.text ?? "").slice(0, 200)}</p>
                {p.status === "failed" && p.result && <p className="small err-text">{p.result}</p>}
              </div>
              <span className="muted small">{i.schedule_at ? when(i.schedule_at) : ago(p.created_at)}</span>
              <span className={`pill ${pillFor[p.status] ?? "lead"}`}>{label}</span>
            </div>
          );
        })}</div> : <div className="empty"><strong>No posts yet.</strong>Ask the Social agent for a week of posts, or make a video and send it here.</div>}
        {posts.some((p) => p.status === "pending") && <p className="small muted" style={{ marginBottom: 0 }}>Posts that need approval are on <Link href="/">Today</Link>.</p>}
      </div>
    </>;
  }
  if (tab === "videos") {
    const sb = await supabaseServer();
    const loc = ctx.current!.id;
    const [jobs, status] = await Promise.all([
      sb.from("crm_render_jobs").select("id, status, progress, error, video_url, poster_url, title, brief, spec, created_at").eq("location_id", loc).is("action_id", null).order("created_at", { ascending: false }).limit(30),
      ghlStatus(loc),
    ]);
    const names = new Map(libraryCatalog().map((t) => [t.id, t.name.split(" ").slice(0, 2).join(" ")]));
    const rows: VideoRow[] = (jobs.data ?? []).map((j) => {
      const sp = (j.spec ?? {}) as { format?: VideoRow["format"]; segments?: { duration?: number; elements?: { template?: string }[] }[] };
      const segments = (sp.segments ?? []).map((s) => ({ label: names.get(s.elements?.[0]?.template ?? "") ?? "Scene", seconds: Number(s.duration) || 0 }));
      return { id: j.id, title: j.title ?? "Video", status: j.status, progress: j.progress, error: j.error, videoUrl: j.video_url, posterUrl: j.poster_url,
        format: sp.format === "1:1" || sp.format === "16:9" ? sp.format : "9:16", seconds: Math.round(segments.reduce((a, s) => a + s.seconds, 0) * 10) / 10, segments, brief: j.brief ?? "", ago: ago(j.created_at),
        waitedMin: Math.floor((Date.now() - new Date(j.created_at).getTime()) / 60000) };
    });
    return <>{head}<VideoStudio rows={rows} connected={status.state === "ready"} /></>;
  }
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
