import { ghlStatus } from "./ghl";
import { sendPending, settle } from "./send";
import { supabaseAdmin } from "./supabase/server";

/**
 * The background sender. Called every minute by the cron route. It works through campaigns that
 * are still sending, with no one signed in, using the same claim-then-send step as the browser.
 * A campaign whose GHL connection is down is left alone and shown as paused, never burned through.
 */
export async function runDueCampaigns(budgetMs = 50_000) {
  const sb = supabaseAdmin();
  const deadline = Date.now() + budgetMs;
  // Start anything whose scheduled time has come. A single update, so two runners cannot both start it.
  await sb.from("crm_campaigns").update({ status: "sending" }).eq("status", "scheduled").lte("scheduled_at", new Date().toISOString());
  const { data: camps } = await sb.from("crm_campaigns")
    .select("id, agency_id, location_id, channel, subject, body, author_id").eq("status", "sending").order("created_at").limit(10);
  const report: { id: string; sent: number; paused?: string }[] = [];
  for (const c of camps ?? []) {
    if (Date.now() >= deadline) break;
    // A send claimed more than ten minutes ago died mid-flight. We cannot know whether it went out,
    // so it is marked failed for a person to check, never retried automatically.
    const cutoff = new Date(Date.now() - 10 * 60_000).toISOString();
    await sb.from("crm_campaign_sends")
      .update({ status: "failed", error: "Interrupted mid-send. Check this contact's conversation before sending again." })
      .eq("campaign_id", c.id).eq("status", "sending").or(`claimed_at.lt.${cutoff},claimed_at.is.null`);
    const g = await ghlStatus(c.location_id);
    if (g.state !== "ready") {
      await sb.from("crm_campaigns").update({ note: `Paused: ${g.detail}` }).eq("id", c.id);
      report.push({ id: c.id, sent: 0, paused: g.state });
      continue;
    }
    const n = await sendPending({ sb, campaign: c, limit: 500, deadline });
    await settle(sb, c.id);
    report.push({ id: c.id, sent: n });
  }
  return report;
}
