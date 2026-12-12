import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * The render queue. Pure supabase-js: used by the CRM (to add a job) and by the worker (to claim and finish one).
 * The worker talks to it through the JobStore interface so its logic can be tested without a database.
 */
export type RenderJob = { id: string; agency_id: string; location_id: string; action_id: string | null; spec: unknown; attempts: number };
export interface JobStore {
  /** Take the next job, or null. Atomic: two workers never get the same one. */
  claim(): Promise<RenderJob | null>;
  heartbeat(id: string, progress: number): Promise<void>;
  complete(job: RenderJob, out: { videoUrl: string; posterUrl: string | null }): Promise<void>;
  /** `retry` puts it back in the queue (a crash may be a blip). Without it, or after 3 attempts, it fails and the waiting approval is marked failed. */
  fail(job: RenderJob, message: string, retry: boolean): Promise<void>;
}
export interface FileStore { put(path: string, localFile: string, contentType: string): Promise<string> }

export const MAX_ATTEMPTS = 3;
/** A job whose worker has said nothing for this long is presumed dead. */
export const STALE_MS = 10 * 60_000;

type Db = SupabaseClient;

export async function enqueueRender(db: Db, a: { agency_id: string; location_id: string; action_id: string; spec: unknown }): Promise<string | null> {
  const { data } = await db.from("crm_render_jobs").insert({ agency_id: a.agency_id, location_id: a.location_id, action_id: a.action_id, spec: a.spec }).select("id").single();
  return data?.id ?? null;
}

export function supabaseJobStore(db: Db): JobStore {
  const now = () => new Date().toISOString();
  return {
    async claim() {
      const { data: q } = await db.from("crm_render_jobs").select("*").eq("status", "queued").order("created_at").limit(1).maybeSingle();
      if (q) {
        // The status check makes the claim atomic: if another worker got there first, this updates nothing.
        const { data } = await db.from("crm_render_jobs").update({ status: "rendering", claimed_at: now(), heartbeat_at: now(), attempts: q.attempts + 1, progress: 0 }).eq("id", q.id).eq("status", "queued").select("*").maybeSingle();
        if (data) return data as RenderJob;
      }
      // A job whose worker died: pick it up again, unless it has already had its attempts.
      const { data: dead } = await db.from("crm_render_jobs").select("*").eq("status", "rendering").lt("heartbeat_at", new Date(Date.now() - STALE_MS).toISOString()).order("created_at").limit(1).maybeSingle();
      if (!dead) return null;
      if (dead.attempts >= MAX_ATTEMPTS) { await this.fail(dead as RenderJob, "The render kept failing.", false); return null; }
      const { data } = await db.from("crm_render_jobs").update({ claimed_at: now(), heartbeat_at: now(), attempts: dead.attempts + 1, progress: 0 }).eq("id", dead.id).eq("status", "rendering").eq("heartbeat_at", dead.heartbeat_at).select("*").maybeSingle();
      return (data as RenderJob) ?? null;
    },
    async heartbeat(id, progress) {
      await db.from("crm_render_jobs").update({ heartbeat_at: now(), progress: Math.max(0, Math.min(99, Math.round(progress))) }).eq("id", id).eq("status", "rendering");
    },
    async complete(job, out) {
      await db.from("crm_render_jobs").update({ status: "done", progress: 100, video_url: out.videoUrl, poster_url: out.posterUrl, error: null, finished_at: now() }).eq("id", job.id);
      if (!job.action_id) return;
      const { data: a } = await db.from("crm_agent_actions").select("input").eq("id", job.action_id).eq("status", "rendering").maybeSingle();
      if (!a) return; // dismissed while it rendered
      // Only moves a still-waiting action: a person who dismissed it meanwhile is not overruled.
      await db.from("crm_agent_actions").update({ input: { ...(a.input as object), video_url: out.videoUrl, poster_url: out.posterUrl }, status: "pending", note: null }).eq("id", job.action_id).eq("status", "rendering");
    },
    async fail(job, message, retry) {
      if (retry && job.attempts < MAX_ATTEMPTS) { await db.from("crm_render_jobs").update({ status: "queued", error: message.slice(0, 500) }).eq("id", job.id); return; }
      await db.from("crm_render_jobs").update({ status: "failed", error: message.slice(0, 500), finished_at: now() }).eq("id", job.id);
      if (job.action_id) await db.from("crm_agent_actions").update({ status: "failed", result: `The video could not be rendered: ${message.slice(0, 300)}`, note: null }).eq("id", job.action_id).eq("status", "rendering");
    },
  };
}
