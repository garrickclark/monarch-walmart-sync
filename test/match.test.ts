import { matchOrders } from "../src/core/match";
import { line, order, txn } from "./fixtures/orders";

const opts = { syncTagIds: ["tag-walmart-sync", "tag-sams-sync"] };

describe("matchOrders", () => {
  it("matches an order to the one transaction with the exact amount", () => {
    const o = order(); // $1.24 on 2026-11-20
    const result = matchOrders([o], [txn({ id: "t1", amount: -124, date: "2026-11-21" })], opts);
    expect(result).toEqual({
      matches: [{ order: o, allocations: [{ transactionId: "t1", charged: 124 }] }],
      needsReview: [],
    });
  });

  it("sends the order to review when nothing fits merchant, amount and date window", () => {
    const o = order(); // $1.24 on 2026-11-20; window is 11-18 .. 11-30
    const result = matchOrders(
      [o],
      [
        txn({ id: "other-store", merchantName: "Kroger" }),
        txn({ id: "too-early", date: "2026-11-17" }),
        txn({ id: "too-late", date: "2026-12-01" }),
        txn({ id: "wrong-amount", amount: -125 }),
      ],
      opts,
    );
    expect(result).toEqual({
      matches: [],
      needsReview: [{ order: o, reason: "no matching transaction", candidateIds: [] }],
    });
  });

  it("accepts the edges of the date window", () => {
    const o = order();
    const early = matchOrders([o], [txn({ id: "a", date: "2026-11-18" })], opts);
    const late = matchOrders([o], [txn({ id: "b", date: "2026-11-30" })], opts);
    expect(early.matches).toHaveLength(1);
    expect(late.matches).toHaveLength(1);
  });

  it("refuses to guess when two transactions fit", () => {
    const o = order();
    const result = matchOrders([o], [txn({ id: "a" }), txn({ id: "b", date: "2026-11-22" })], opts);
    expect(result).toEqual({
      matches: [],
      needsReview: [{ order: o, reason: "multiple candidate transactions", candidateIds: ["a", "b"] }],
    });
  });

  it("matches a refund to a credit, not a charge", () => {
    const refund = order({ kind: "refund" });
    const result = matchOrders(
      [refund],
      [txn({ id: "charge", amount: -124 }), txn({ id: "credit", amount: 124 })],
      opts,
    );
    expect(result.matches).toEqual([{ order: refund, allocations: [{ transactionId: "credit", charged: 124 }] }]);
  });

  it("matches only the card portion of a mixed payment", () => {
    const o = order({
      payments: [
        { method: "giftcard", amount: 100 },
        { method: "card", amount: 24 },
      ],
    });
    const result = matchOrders([o], [txn({ id: "full", amount: -124 }), txn({ id: "card", amount: -24 })], opts);
    expect(result.matches).toEqual([{ order: o, allocations: [{ transactionId: "card", charged: 24 }] }]);
  });

  it("matches nothing when the order was paid entirely without a card", () => {
    const o = order({ payments: [{ method: "ebt", amount: 124 }] });
    const result = matchOrders([o], [txn({ id: "t1", amount: -124 })], opts);
    expect(result.matches).toEqual([]);
    expect(result.needsReview).toEqual([]);
  });

  it("matches each shipment to its own charge", () => {
    const o = order({
      lines: [line({ id: "1", amount: 600 }), line({ id: "2", amount: 400 })],
      shipments: [
        { id: "s1", charged: 600, lineIds: ["1"] },
        { id: "s2", charged: 400, lineIds: ["2"] },
      ],
    });
    const result = matchOrders(
      [o],
      [txn({ id: "c1", amount: -600, date: "2026-11-21" }), txn({ id: "c2", amount: -400, date: "2026-11-25" })],
      opts,
    );
    expect(result.matches).toEqual([
      {
        order: o,
        allocations: [
          { transactionId: "c1", charged: 600, lineIds: ["1"] },
          { transactionId: "c2", charged: 400, lineIds: ["2"] },
        ],
      },
    ]);
  });

  it("matches up to three charges that add up to the order total", () => {
    const o = order({ lines: [line({ id: "1", amount: 1000 })] });
    const result = matchOrders(
      [o],
      [
        txn({ id: "x", amount: -500 }),
        txn({ id: "y", amount: -300 }),
        txn({ id: "z", amount: -200, date: "2026-11-24" }),
        txn({ id: "noise", amount: -999 }),
      ],
      opts,
    );
    expect(result.matches).toEqual([
      {
        order: o,
        allocations: [
          { transactionId: "x", charged: 500 },
          { transactionId: "y", charged: 300 },
          { transactionId: "z", charged: 200 },
        ],
      },
    ]);
  });

  it("sends the order to review when more than one combination adds up", () => {
    const o = order({ lines: [line({ id: "1", amount: 1000 })] });
    const result = matchOrders(
      [o],
      [txn({ id: "a", amount: -600 }), txn({ id: "b", amount: -400 }), txn({ id: "c", amount: -400 })],
      opts,
    );
    expect(result.matches).toEqual([]);
    expect(result.needsReview).toEqual([
      { order: o, reason: "multiple candidate transactions", candidateIds: ["a", "b", "c"] },
    ]);
  });

  it("ignores transactions already tagged by a sync", () => {
    const o = order();
    const result = matchOrders(
      [o],
      [txn({ id: "synced", tagIds: ["tag-walmart-sync"] }), txn({ id: "fresh", tagIds: ["tag-other"] })],
      opts,
    );
    expect(result.matches).toEqual([{ order: o, allocations: [{ transactionId: "fresh", charged: 124 }] }]);
  });

  it("only looks at the chosen accounts when an account filter is set", () => {
    const o = order();
    const result = matchOrders(
      [o],
      [txn({ id: "debit", accountId: "debit-1" }), txn({ id: "card", accountId: "card-1" })],
      { ...opts, accountIds: ["card-1"] },
    );
    expect(result.matches).toEqual([{ order: o, allocations: [{ transactionId: "card", charged: 124 }] }]);
  });

  it("sends both orders to review when they would claim the same transaction", () => {
    const a = order({ id: "A" });
    const b = order({ id: "B", orderDate: "2026-11-22" });
    const result = matchOrders([a, b], [txn({ id: "t1", date: "2026-11-23" })], opts);
    expect(result.matches).toEqual([]);
    expect(result.needsReview).toEqual([
      { order: a, reason: "transaction also matches another order", candidateIds: ["t1"] },
      { order: b, reason: "transaction also matches another order", candidateIds: ["t1"] },
    ]);
  });
});
