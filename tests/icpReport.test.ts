import { describe, expect, it } from "vitest";
import { icpFunnel, parseDays } from "@/lib/icpReport";

describe("icpFunnel", () => {
  const contacts = [{ id: "a1", tags: ["icp:agency"] }, { id: "a2", tags: ["icp:agency", "list:x"] }, { id: "s1", tags: ["icp:smb"] }, { id: "n1", tags: [] }];
  const msgs = [{ contact_id: "a1", direction: "outbound" }, { contact_id: "a1", direction: "inbound" }, { contact_id: "a2", direction: "outbound" }, { contact_id: "s1", direction: "inbound" }];
  const deals = [{ contact_id: "a1", status: "won", value: "5000" }, { contact_id: "a2", status: "open", value: 100 }, { contact_id: null, status: "won", value: 9 }];
  const r = Object.fromEntries(icpFunnel(contacts, msgs, deals).map((x) => [x.key, x]));
  it("counts leads, messaged, replied and reply rate", () => { expect(r.agency).toMatchObject({ leads: 2, contacted: 2, replied: 1, replyRate: 50 }); expect(r.smb).toMatchObject({ leads: 1, contacted: 0, replied: 0, replyRate: 0 }); });
  it("rolls deals up by the contact's ICP and ignores dealless contacts", () => { expect(r.agency).toMatchObject({ deals: 2, won: 1, wonValue: 5000 }); expect(r.none.deals).toBe(0); });
});
describe("parseDays", () => { it("allows 7, 30, 90 and defaults to 30", () => { expect([parseDays("7"), parseDays("90"), parseDays("5"), parseDays(undefined)]).toEqual([7, 90, 30, 30]); }); });
