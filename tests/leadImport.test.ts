import { describe, expect, it } from "vitest";
import { guessIcp, icpOf, listsOf, mergeTags, parseCsv, readLeads, tagsFor } from "@/lib/leadImport";

const apollo = `First Name,Last Name,Title,Company Name,Email,Mobile Phone,Corporate Phone
Jo,Lee,Founder,Bright Digital Agency,JO@brightagency.com,+1 555 000 1111,+1 555 999 0000
Sam,"O'Neil, Jr",Owner,Sam's Plumbing,sam@plumb.com,,
Jo,Lee,Founder,Bright Digital Agency,jo@brightagency.com,,
,,,,nope,,
Bad,Email,,Acme,not-an-email,,
`;
describe("parseCsv", () => {
  it("handles quotes, commas in fields and CRLF", () => {
    expect(parseCsv('a,b\r\n"x, y","say ""hi"""\r\n')).toEqual([["a", "b"], ["x, y", 'say "hi"']]);
  });
});
describe("readLeads (Apollo export)", () => {
  const r = readLeads(parseCsv(apollo));
  it("maps columns, lowercases email, prefers mobile phone", () => {
    expect(r.leads[0]).toMatchObject({ first_name: "Jo", email: "jo@brightagency.com", phone: "+1 555 000 1111", company: "Bright Digital Agency", title: "Founder" });
    expect(r.leads[1].last_name).toBe("O'Neil, Jr");
  });
  it("dedupes and skips unusable rows", () => { expect(r.leads).toHaveLength(2); expect(r.skipped).toEqual({ noContact: 2, duplicates: 1, badEmail: 2 }); });
  it("flags a file with no email or phone column", () => expect(readLeads(parseCsv("a,b\n1,2")).unmapped).toBe(true));
});
describe("ICP and tags", () => {
  it("guesses agency from company or title", () => { expect(guessIcp("Bright Digital Agency")).toBe("agency"); expect(guessIcp("Sam's Plumbing", "Owner")).toBe("smb"); });
  it("tags with icp and list", () => expect(tagsFor({ first_name: null, last_name: null, email: null, phone: null, company: "X Media", title: null }, "Dec", "auto")).toEqual(["icp:agency", "list:Dec"]));
  it("explicit ICP wins over the guess", () => expect(tagsFor({ first_name: null, last_name: null, email: null, phone: null, company: "X Media", title: null }, "Dec", "smb")[0]).toBe("icp:smb"));
  it("merge keeps the existing ICP and never duplicates", () => {
    const t = mergeTags(["icp:smb", "vip"], ["icp:agency", "list:Dec", "LIST:dec"]);
    expect(t).toEqual(["icp:smb", "vip", "list:Dec"]); expect(icpOf(t)).toBe("smb"); expect(listsOf(t)).toEqual(["Dec"]);
  });
});

import { phoneKey, unclosedQuote } from "@/lib/leadImport";
describe("QA fixes", () => {
  it("phoneKey matches formats", () => { expect(phoneKey("+1 (555) 000-1111")).toBe(phoneKey("5550001111")); expect(phoneKey("123")).toBeNull(); });
  it("detects an unterminated quote but not doubled quotes", () => { expect(unclosedQuote('a,"b\nc,d')).toBe(true); expect(unclosedQuote('a,"say ""hi"""')).toBe(false); });
});
