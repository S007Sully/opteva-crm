import { describe, expect, it } from "vitest";
import { checkWebhookSecret } from "@/lib/webhookAuth";

const want = "s3cret-value";
describe("checkWebhookSecret", () => {
  it("accepts the x-webhook-secret header", () => expect(checkWebhookSecret({ want, header: want })).toEqual({ ok: true, via: "header" }));
  it("accepts a Bearer token", () => expect(checkWebhookSecret({ want, authorization: `Bearer ${want}` })).toEqual({ ok: true, via: "bearer" }));
  it("still accepts the legacy query secret by default", () => expect(checkWebhookSecret({ want, query: want })).toEqual({ ok: true, via: "query" }));
  it("refuses the query secret once GHL_WEBHOOK_ALLOW_QUERY_SECRET=false", () => {
    for (const v of ["false", "0", "off", "FALSE"]) expect(checkWebhookSecret({ want, query: want, allowQuery: v }).ok).toBe(false);
  });
  it("header still works when query is disabled", () => expect(checkWebhookSecret({ want, header: want, allowQuery: "false" }).ok).toBe(true));
  it("rejects wrong, empty, missing and different-length secrets", () => {
    expect(checkWebhookSecret({ want, header: "nope" }).ok).toBe(false);
    expect(checkWebhookSecret({ want, header: want + "x" }).ok).toBe(false);
    expect(checkWebhookSecret({ want, authorization: "Bearer " }).ok).toBe(false);
    expect(checkWebhookSecret({ want }).ok).toBe(false);
  });
  it("fails closed when the server has no secret configured", () => {
    expect(checkWebhookSecret({ want: undefined, header: "" }).ok).toBe(false);
    expect(checkWebhookSecret({ want: "", header: "", query: "" }).ok).toBe(false);
  });
});
