import Link from "next/link";
import { brand as wl } from "@/lib/brand";
import { getContext } from "@/lib/context";
import { supabaseServer } from "@/lib/supabase/server";
import { NewVideo, VideoEditor, type VideoRow } from "@/components/VideoStudio";

export const maxDuration = 60;

export default async function VideoPage({ searchParams }: { searchParams: Promise<{ id?: string; new?: string }> }) {
  const sp = await searchParams;
  const ctx = await getContext();
  if (!ctx.canWrite) return (
    <>
      <div className="head"><div><h1>Video Studio</h1><p>Videos for your business</p></div></div>
      <div className="card empty"><strong>Video Studio is for the team.</strong>Ask {wl.support} if you need a video prepared.</div>
    </>
  );
  const sb = await supabaseServer();
  const { data, error } = await sb.from("crm_videos").select("id, title, brief, scenes, original_scenes, captions, voice, brand_style, status, updated_at")
    .eq("location_id", ctx.current!.id).order("updated_at", { ascending: false }).limit(50);
  const rows = (data ?? []) as unknown as VideoRow[];
  const current = sp.new ? null : rows.find((r) => r.id === sp.id) ?? rows[0] ?? null;
  return (
    <>
      <div className="head">
        <div><p className="eyebrow">CREATE · REFINE · SHARE</p><h1>Video Studio</h1><p>Turn a simple idea into a script and shot list. Tell the copilot what to change; you approve every edit.</p></div>
        <Link href="/video?new=1" className="btn btn-primary">+ New video</Link>
      </div>
      {error && <div className="card empty"><strong>Video Studio is not set up yet.</strong>Run migration 0011_video_projects.sql in Supabase, then refresh.</div>}
      {!error && rows.length > 0 && (
        <div className="tprojects" role="tablist" aria-label="Videos">
          {rows.map((r) => <Link key={r.id} href={`/video?id=${r.id}`} role="tab" aria-selected={current?.id === r.id} className={`tchip ${current?.id === r.id ? "on" : ""}`}>{r.title}</Link>)}
        </div>
      )}
      {!error && (current ? <VideoEditor key={current.id} v={current} /> : <NewVideo first={!rows.length} />)}
    </>
  );
}
