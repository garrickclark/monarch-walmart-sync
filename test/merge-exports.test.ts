import { describe, expect, it } from "vitest";
import { mergeExports, type OrderExport } from "../src/plan";
import { line, order } from "./fixtures/orders";

const exp = (p: Partial<OrderExport>): OrderExport => ({
  version: 1,
  exportedAt: "2026-12-14T12:00:00Z",
  since: "2026-11-14",
  orders: [],
  problems: [],
  ...p,
});

describe("mergeExports", () => {
  it("combines a Walmart-only and a Sam's-only export", () => {
    const w = order({ retailer: "walmart", id: "W1" });
    const s = order({ retailer: "samsclub", id: "S1" });
    const merged = mergeExports([exp({ orders: [w] }), exp({ orders: [s], exportedAt: "2026-12-14T13:00:00Z" })]);
    expect(merged.orders.map((o) => o.id).sort()).toEqual(["S1", "W1"]);
    expect(merged.exportedAt).toBe("2026-12-14T13:00:00Z");
  });

  it("keeps the newest copy of an order exported more than once", () => {
    const older = order({ id: "W1", total: 1000, lines: [line({ id: "l1", amount: 1000 })] });
    const newer = order({ id: "W1", total: 900, lines: [line({ id: "l1", amount: 900 })] });
    const merged = mergeExports([
      exp({ orders: [newer], exportedAt: "2026-12-14T13:00:00Z" }),
      exp({ orders: [older], exportedAt: "2026-12-13T13:00:00Z" }),
    ]);
    expect(merged.orders).toEqual([newer]);
  });

  it("drops an older problem once a newer export reads the order", () => {
    const fixed = order({ id: "W1" });
    const merged = mergeExports([
      exp({ problems: [{ retailer: "walmart", orderId: "W1", reason: "doesn't add up" }], exportedAt: "2026-12-13T00:00:00Z" }),
      exp({ orders: [fixed] }),
    ]);
    expect(merged.orders).toEqual([fixed]);
    expect(merged.problems).toEqual([]);
  });

  it("keeps the earliest look-back date", () => {
    expect(mergeExports([exp({ since: "2026-11-14" }), exp({ since: "2026-11-01" })]).since).toBe("2026-11-01");
  });

  it("refuses an export of another version", () => {
    expect(() => mergeExports([exp({ version: 2 })])).toThrow(/version/);
  });
});
