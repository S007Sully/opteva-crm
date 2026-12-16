import { describe, it, expect } from "vitest";
import { parseCsv, readLeads, mergeTags } from "@/lib/leadImport";
import { checkWebhookSecret } from "@/lib/webhookAuth";

const leads = (csv: string) => readLeads(parseCsv(csv));

describe("lead CSV edge cases", () => {
  it("parses 50k rows quickly", () => {
    const rows = ["Email,First Name"]; for (let i = 0; i < 50000; i++) rows.push(`u${i}@x.com,N${i}`);
    const t = Date.now(); expect(leads(rows.join("\n")).leads.length).toBe(50000); expect(Date.now() - t).toBeLessThan(3000);
  });
  it("dedupes case-insensitive emails and differently formatted phones", () => {
    const r = leads("Email,Phone\nA@x.com,\na@X.com,\n,(555) 123-4567\n,555.123.4567");
    expect(r.leads.length).toBe(2); expect(r.skipped.duplicates).toBe(2);
  });
  it("strips mailto: and angle brackets from emails", () => {
    expect(leads("Email\nmailto:a@x.com\n<b@x.com>").leads.map((l) => l.email)).toEqual(["a@x.com", "b@x.com"]);
  });
  it("reads semicolon and tab separated exports", () => {
    expect(leads("Email;Name\na@x.com;Bob").leads[0]).toMatchObject({ email: "a@x.com", first_name: "Bob" });
    expect(leads("Email\tName\na@x.com\tBob").leads[0]).toMatchObject({ email: "a@x.com", first_name: "Bob" });
  });
  it("keeps commas inside quoted fields when the file is comma separated", () => {
    expect(leads('Email,Company\na@x.com,"Acme; Inc, LLC"').leads[0].company).toBe("Acme; Inc, LLC");
  });
  it("header only gives no leads", () => expect(leads("Email").leads.length).toBe(0));
  it("mergeTags caps at 30", () => {
    expect(mergeTags(Array.from({ length: 30 }, (_, i) => "t" + i), ["list:X"]).length).toBe(30);
  });
});

describe("webhook secret edge cases", () => {
  it("never throws on non-ASCII values of the same character length", () => {
    expect(checkWebhookSecret({ want: "abcdef", header: "éééééé" }).ok).toBe(false);
    expect(checkWebhookSecret({ want: "abcdef", authorization: "Bearer éééééé" }).ok).toBe(false);
    expect(checkWebhookSecret({ want: "abcdef", query: "éééééé" }).ok).toBe(false);
  });
  it("rejects when no secret is configured", () => expect(checkWebhookSecret({ want: "", header: "" }).ok).toBe(false));
  it("refuses the query secret when disabled, in any case", () => {
    expect(checkWebhookSecret({ want: "s", query: "s", allowQuery: " FALSE " }).ok).toBe(false);
  });
});
