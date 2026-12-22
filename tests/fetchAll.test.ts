import { describe, expect, it } from "vitest";
import { fetchAll } from "@/lib/fetchAll";

const table = (n: number) => {
  const rows = Array.from({ length: n }, (_, i) => i);
  const make = () => {
    let a = 0, b = n;
    const q: any = { range: (x: number, y: number) => { a = x; b = y + 1; return q; }, then: (ok: any) => ok({ data: rows.slice(a, b), error: null }) };
    return q;
  };
  return make;
};

describe("fetchAll", () => {
  it("reads past the 1,000 row cap", async () => { expect((await fetchAll(table(2350))).length).toBe(2350); });
  it("handles an exact page boundary and an empty table", async () => {
    expect((await fetchAll(table(2000))).length).toBe(2000);
    expect((await fetchAll(table(0))).length).toBe(0);
  });
  it("stops at maxRows", async () => { expect((await fetchAll(table(5000), 2000)).length).toBe(2000); });
});
