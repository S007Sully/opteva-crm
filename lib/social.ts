import { ghl } from "./ghl";

/**
 * Publishing through GHL's Social Planner. Everything GHL-specific about posting lives in this file.
 *
 * NOT YET CONFIRMED AGAINST GHL'S DOCS OR A LIVE POST. The endpoint paths, the field names in the post body, the media
 * "type" value and the shape of the accounts response are written from memory of the Social Planner API. The first real post
 * settles it. GHL's own error text is passed back to the approval card, so a wrong field shows up as a readable message and
 * is a one-file fix here. The stored GHL token also needs the Social Planner scopes, or GHL will refuse with a permissions error.
 */
export type SocialAccount = { id: string; platform: string; name: string };

/** One network, however GHL spells it. */
export const normPlatform = (p: unknown) => {
  const t = String(p ?? "").toLowerCase().replace(/[^a-z]/g, "");
  if (t.startsWith("google") || t === "gmb") return "google";
  if (t === "twitter" || t === "x") return "x";
  return t;
};

export async function listAccounts(loc: string): Promise<{ ok: true; accounts: SocialAccount[] } | { ok: false; error: string }> {
  const r = await ghl<any>(loc, "GET", (g) => `/social-media-posting/${g}/accounts`);
  if (!r.ok) return { ok: false, error: r.skipped ? r.reason : `GHL would not list the social accounts: ${r.reason}` };
  const raw: any[] = r.data?.results?.accounts ?? r.data?.accounts ?? [];
  const accounts = raw.filter((a) => a?.id && !a.isExpired && !a.deleted)
    .map((a) => ({ id: String(a.id), platform: normPlatform(a.platform ?? a.type), name: String(a.name ?? a.platform ?? "Account") }));
  return { ok: true, accounts };
}

const mime = (url: string) => {
  const e = url.split("?")[0].split(".").pop()?.toLowerCase();
  return e === "png" ? "image/png" : e === "gif" ? "image/gif" : e === "webp" ? "image/webp" : "image/jpeg";
};

/** Schedule one post: one GHL call per platform, because each platform gets its own wording. */
export async function publishPost(loc: string, input: { image_url: string | null; video_url?: string | null; schedule_at: string; variants: { platform: string; text: string }[] }): Promise<{ ok: boolean; message: string }> {
  const acc = await listAccounts(loc);
  if (!acc.ok) return { ok: false, message: acc.error };
  const done: string[] = []; const failed: string[] = [];
  for (const v of input.variants) {
    const p = normPlatform(v.platform);
    const ids = acc.accounts.filter((a) => a.platform === p).map((a) => a.id);
    if (!ids.length) { failed.push(`${v.platform} (no connected account)`); continue; }
    const res = await ghl<any>(loc, "POST", (g) => `/social-media-posting/${g}/posts`, {
      accountIds: ids, type: "post", summary: v.text, scheduleDate: input.schedule_at,
      ...(input.video_url ? { media: [{ url: input.video_url, type: "video/mp4" }] } : input.image_url ? { media: [{ url: input.image_url, type: mime(input.image_url) }] } : {}),
    });
    (res.ok ? done : failed).push(res.ok ? v.platform : `${v.platform} (${res.reason})`);
  }
  if (!failed.length) return { ok: true, message: `Scheduled on ${done.join(", ")}.` };
  return { ok: false, message: `${done.length ? `Scheduled on ${done.join(", ")}. ` : ""}Failed: ${failed.join("; ")}. Do not approve this again if part of it went out; check the Social Planner in GHL.` };
}
