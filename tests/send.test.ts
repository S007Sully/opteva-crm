import { beforeEach, describe, expect, it, vi } from "vitest";

const ghl = vi.fn();
vi.mock("@/lib/ghl", () => ({ ghl: (...a: unknown[]) => ghl(...a), V_CONVERSATIONS: "v-conv" }));
import { deliver, personalize, sendPending, settle, tally } from "@/lib/send";

type Row = Record<string, any>;
/** Minimal in-memory stand-in for the Supabase query builder: eq/in/limit/select/update/upsert/maybeSingle, thenable. */
function fakeDb(tables: Record<string, Row[]>) {
  const upserts: Row[] = [];
  const from = (name: string) => {
    const rows = (tables[name] ??= []);
    let filters: ((r: Row) => boolean)[] = [];
    let patch: Row | null = null; let lim = Infinity; let head = false; let count = false; let wantRows = false;
    const run = () => {
      const hit = rows.filter((r) => filters.every((f) => f(r)));
      if (patch) hit.forEach((r) => Object.assign(r, patch));
      const out = hit.slice(0, lim);
      return { data: head ? null : out, count: count ? hit.length : null, error: null };
    };
    const b: any = {
      select(_c?: string, o?: { count?: string; head?: boolean }) { wantRows = true; count = !!o?.count; head = !!o?.head; return b; },
      eq(c: string, v: unknown) { filters.push((r) => r[c] === v); return b; },
      in(c: string, v: unknown[]) { filters.push((r) => v.includes(r[c])); return b; },
      limit(n: number) { lim = n; return b; },
      update(p: Row) { patch = p; return b; },
      upsert(p: Row) { upserts.push({ table: name, ...p }); rows.push(p); return b; },
      maybeSingle: async () => ({ data: run().data?.[0] ?? null, error: null }),
      then: (res: (v: unknown) => unknown) => Promise.resolve(run()).then(res),
    };
    void wantRows;
    return b;
  };
  return { sb: { from } as any, tables, upserts };
}

const base = { agency_id: "a", location_id: "L" };
const contact = (o: Row = {}) => ({ id: "c1", location_id: "L", ghl_contact_id: "g1", first_name: "Ann", email: "a@x.com", phone: "+1555", sms_opt_out: false, email_opt_out: false, ...o });
beforeEach(() => { ghl.mockReset(); ghl.mockResolvedValue({ ok: true, data: { messageId: "m1" } }); });

describe("personalize", () => {
  it("fills first_name with whitespace and case tolerance", () => expect(personalize("Hi {{ First_Name }}!", " Ann ")).toBe("Hi Ann!"));
  it("falls back to there", () => { expect(personalize("Hi {{first_name}}", null)).toBe("Hi there"); expect(personalize("Hi {{first_name}}", "  ")).toBe("Hi there"); });
});

describe("deliver", () => {
  const args = (db: ReturnType<typeof fakeDb>, o: Row = {}) => ({ sb: db.sb, loc: "L", base, userId: "u", contactId: "c1", channel: "sms" as const, subject: null, body: "Hi {{first_name}}", ...o });
  it("sends an SMS via GHL and records it", async () => {
    const db = fakeDb({ crm_contacts: [contact()] });
    expect(await deliver(args(db))).toEqual({ ok: true });
    expect(ghl.mock.calls[0].slice(1)).toEqual(["POST", "/conversations/messages", { type: "SMS", contactId: "g1", message: "Hi Ann" }, "v-conv"]);
    expect(db.upserts[0]).toMatchObject({ table: "crm_activities", kind: "sms", direction: "outbound", ghl_message_id: "m1", body: "Hi Ann" });
  });
  it("never sends to an SMS opt-out, and marks it skippable", async () => {
    const db = fakeDb({ crm_contacts: [contact({ sms_opt_out: true })] });
    expect(await deliver(args(db))).toMatchObject({ ok: false, skip: true });
    expect(ghl).not.toHaveBeenCalled(); expect(db.upserts).toHaveLength(0);
  });
  it("never sends email to an email opt-out", async () => {
    const db = fakeDb({ crm_contacts: [contact({ email_opt_out: true })] });
    expect(await deliver(args(db, { channel: "email", subject: "S" }))).toMatchObject({ ok: false, skip: true });
    expect(ghl).not.toHaveBeenCalled();
  });
  it("an SMS opt-out does not block email", async () => {
    const db = fakeDb({ crm_contacts: [contact({ sms_opt_out: true })] });
    expect(await deliver(args(db, { channel: "email", subject: "Hello {{first_name}}", body: "a<b\nline2" }))).toEqual({ ok: true });
    expect(ghl.mock.calls[0][3]).toEqual({ type: "Email", contactId: "g1", subject: "Hello Ann", html: "a&lt;b<br>line2" });
  });
  it("fails without a phone, email, or GHL link, and does not send", async () => {
    for (const [c, ch] of [[{ phone: null }, "sms"], [{ email: null }, "email"], [{ ghl_contact_id: null }, "sms"]] as const) {
      const db = fakeDb({ crm_contacts: [contact(c)] });
      expect(await deliver(args(db, { channel: ch, subject: "S" }))).toMatchObject({ ok: false });
    }
    expect(ghl).not.toHaveBeenCalled();
  });
  it("does not record the message when GHL rejects it", async () => {
    ghl.mockResolvedValue({ ok: false, reason: "boom" });
    const db = fakeDb({ crm_contacts: [contact()] });
    expect(await deliver(args(db))).toMatchObject({ ok: false, error: expect.stringContaining("boom") });
    expect(db.upserts).toHaveLength(0);
  });
  it("only reads contacts from the given location", async () => {
    const db = fakeDb({ crm_contacts: [contact({ location_id: "OTHER" })] });
    expect(await deliver(args(db))).toMatchObject({ ok: false });
    expect(ghl).not.toHaveBeenCalled();
  });
});

describe("sendPending / settle", () => {
  const camp = { id: "k1", ...base, channel: "sms" as const, subject: null, body: "Hi", author_id: "u" };
  const sends = (statuses: string[]) => statuses.map((status, i) => ({ campaign_id: "k1", contact_id: `c${i}`, status }));
  const contacts = (n: number, o: Row = {}) => Array.from({ length: n }, (_, i) => contact({ id: `c${i}`, ghl_contact_id: `g${i}`, ...o }));

  it("claims and sends each pending recipient once", async () => {
    const db = fakeDb({ crm_campaign_sends: sends(["pending", "pending", "pending"]), crm_contacts: contacts(3) });
    expect(await sendPending({ sb: db.sb, campaign: camp, limit: 2, deadline: Date.now() + 5000 })).toBe(2);
    expect(ghl).toHaveBeenCalledTimes(2);
    expect(db.tables.crm_campaign_sends.map((r) => r.status)).toEqual(["sent", "sent", "pending"]);
    expect(await sendPending({ sb: db.sb, campaign: camp, limit: 5, deadline: Date.now() + 5000 })).toBe(1);
    expect(ghl).toHaveBeenCalledTimes(3);
  });
  it("skips rows already claimed by another runner", async () => {
    const db = fakeDb({ crm_campaign_sends: sends(["sending", "sent"]), crm_contacts: contacts(2) });
    expect(await sendPending({ sb: db.sb, campaign: camp, limit: 5, deadline: Date.now() + 5000 })).toBe(0);
    expect(ghl).not.toHaveBeenCalled();
  });
  it("marks opted-out recipients skipped, not failed, and never sends to them", async () => {
    const db = fakeDb({ crm_campaign_sends: sends(["pending"]), crm_contacts: contacts(1, { sms_opt_out: true }) });
    await sendPending({ sb: db.sb, campaign: camp, limit: 5, deadline: Date.now() + 5000 });
    expect(db.tables.crm_campaign_sends[0]).toMatchObject({ status: "skipped" });
    expect(ghl).not.toHaveBeenCalled();
  });
  it("marks a GHL failure failed with a truncated error", async () => {
    ghl.mockResolvedValue({ ok: false, reason: "x".repeat(500) });
    const db = fakeDb({ crm_campaign_sends: sends(["pending"]), crm_contacts: contacts(1) });
    await sendPending({ sb: db.sb, campaign: camp, limit: 5, deadline: Date.now() + 5000 });
    const r = db.tables.crm_campaign_sends[0];
    expect(r.status).toBe("failed"); expect(r.error.length).toBeLessThanOrEqual(300);
  });
  it("stops at the deadline without claiming anything", async () => {
    const db = fakeDb({ crm_campaign_sends: sends(["pending"]), crm_contacts: contacts(1) });
    expect(await sendPending({ sb: db.sb, campaign: camp, limit: 5, deadline: Date.now() - 1 })).toBe(0);
    expect(db.tables.crm_campaign_sends[0].status).toBe("pending");
  });
  it("tally counts by status and settle closes a finished campaign", async () => {
    const db = fakeDb({ crm_campaign_sends: sends(["sent", "sent", "failed", "skipped"]), crm_campaigns: [{ id: "k1", status: "sending" }] });
    expect(await tally(db.sb, "k1")).toEqual({ pending: 0, sending: 0, sent: 2, failed: 1 });
    await settle(db.sb, "k1");
    expect(db.tables.crm_campaigns[0]).toMatchObject({ status: "done", sent: 2, failed: 1 });
  });
  it("settle leaves a campaign open while recipients remain", async () => {
    const db = fakeDb({ crm_campaign_sends: sends(["sent", "pending"]), crm_campaigns: [{ id: "k1", status: "sending" }] });
    await settle(db.sb, "k1");
    expect(db.tables.crm_campaigns[0].status).toBe("sending");
  });
});
