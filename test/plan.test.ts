import { buildSyncPlan, checkConfig, type ConnectorTransaction, type SyncConfig } from "../src/plan";
import { line, order } from "./fixtures/orders";
import type { Order } from "../src/core/types";

const config: SyncConfig = {
  categoryMap: {
    departments: { Grocery: "cat-groceries", Household: "cat-household" },
    products: {},
    keywordRules: [],
    tipCategoryId: "cat-delivery",
  },
  tagIds: { walmart: "tag-walmart-sync", samsclub: "tag-sams-sync" },
};

const exported = (orders: Order[]) => ({ version: 1, exportedAt: "2026-12-11T12:00:00Z", since: "2026-09-12", orders, problems: [] });

function ctx(p: Partial<ConnectorTransaction> = {}): ConnectorTransaction {
  return {
    id: "t1",
    date: "2026-11-21",
    pending: false,
    merchant: "Walmart",
    amount: -1.24,
    category_id: "cat-shopping",
    account_id: "card-1",
    is_split: false,
    notes: null,
    tag_ids: [],
    ...p,
  };
}

describe("buildSyncPlan", () => {
  it("recategorizes, notes and tags a single-category order, keeping existing tags", () => {
    const plan = buildSyncPlan(exported([order()]), [ctx({ tag_ids: ["tag-mine"], notes: "my note" })], config);
    expect(plan).toMatchObject({
      needDetails: [],
      calls: [
        {
          tool: "UpdateTransaction",
          args: {
            transaction_id: "t1",
            category_id: "cat-groceries",
            tag_ids: ["tag-mine", "tag-walmart-sync"],
            notes: [
              "my note",
              "",
              "— Walmart sync — Order #2000123-45678 · https://www.walmart.com/orders/2000123-45678",
              "2× Bananas  $1.24",
              "Tax $0.00",
            ].join("\n"),
          },
        },
      ],
      needsReview: [],
    });
  });

  it("asks for details instead of writing when a matched transaction was loaded without notes and tags", () => {
    const { notes: _n, tag_ids: _t, ...bare } = ctx({ id: "t9" });
    const plan = buildSyncPlan(exported([order()]), [bare], config);
    expect(plan).toMatchObject({ needDetails: ["t9"], calls: [], needsReview: [] });
  });

  it("splits a multi-category order and puts notes and tags on the parent", () => {
    const o = order({
      lines: [
        line({ id: "1", name: "Bananas", amount: 300, department: "Grocery" }),
        line({ id: "2", name: "Soap", amount: 100, department: "Household" }),
      ],
      tax: 40,
    });
    const plan = buildSyncPlan(exported([o]), [ctx({ amount: -4.4 })], config);
    expect(plan.calls).toEqual([
      {
        tool: "UpdateTransactionSplits",
        args: {
          transaction_id: "t1",
          splits: JSON.stringify([
            { amount: -3.3, category_id: "cat-groceries", tag_ids: ["tag-walmart-sync"] },
            { amount: -1.1, category_id: "cat-household", tag_ids: ["tag-walmart-sync"] },
          ]),
        },
      },
      {
        tool: "UpdateTransaction",
        args: {
          transaction_id: "t1",
          tag_ids: ["tag-walmart-sync"],
          notes: [
            "— Walmart sync — Order #2000123-45678 · https://www.walmart.com/orders/2000123-45678",
            "1× Bananas  $3.00",
            "1× Soap  $1.00",
            "Tax $0.40",
          ].join("\n"),
        },
      },
    ]);
  });

  it("puts a separately charged tip in the tip category and the rest without the tip", () => {
    const o = order({ lines: [line({ id: "1", amount: 1000, department: "Grocery" })], tip: 500 });
    const plan = buildSyncPlan(
      exported([o]),
      [ctx({ id: "goods", amount: -10 }), ctx({ id: "tip", amount: -5, date: "2026-11-23" })],
      config,
    );
    expect(plan.calls.map((c) => [c.tool, c.args.transaction_id, "category_id" in c.args ? c.args.category_id : null])).toEqual([
      ["UpdateTransaction", "goods", "cat-groceries"],
      ["UpdateTransaction", "tip", "cat-delivery"],
    ]);
  });

  it("ignores pending transactions and reports the order with its link", () => {
    const plan = buildSyncPlan(exported([order()]), [ctx({ pending: true })], config);
    expect(plan).toMatchObject({
      needDetails: [],
      calls: [],
      needsReview: [
        {
          retailer: "walmart",
          orderId: "2000123-45678",
          url: "https://www.walmart.com/orders/2000123-45678",
          reason: "no matching transaction",
          candidateIds: [],
        },
      ],
    });
  });

  it("ignores the pieces of an already-split transaction", () => {
    const plan = buildSyncPlan(exported([order()]), [ctx({ original_transaction_id: "parent-1" })], config);
    expect(plan.needsReview).toMatchObject([{ reason: "no matching transaction" }]);
  });

  it("leaves a transaction you split by hand alone and says so", () => {
    const plan = buildSyncPlan(exported([order()]), [ctx({ is_split: true })], config);
    expect(plan.calls).toEqual([]);
    expect(plan.needsReview).toEqual([expect.objectContaining({ reason: "already split by hand", candidateIds: ["t1"] })]);
  });

  it("passes along orders the extension couldn't read", () => {
    const exp = { ...exported([]), problems: [{ retailer: "samsclub" as const, orderId: "SC-1", reason: "doesn't add up" }] };
    expect(buildSyncPlan(exp, [], config).needsReview).toEqual([
      {
        retailer: "samsclub",
        orderId: "SC-1",
        url: "https://www.samsclub.com/en/orders/SC-1",
        reason: "couldn't read order: doesn't add up",
        candidateIds: [],
      },
    ]);
  });

  it("rejects an export file from an unknown version", () => {
    expect(() => buildSyncPlan({ ...exported([]), version: 2 }, [], config)).toThrow(/export version 2/);
  });

  it("skips orders recorded as synced in an earlier run", () => {
    const plan = buildSyncPlan(exported([order()]), [ctx()], config, ["walmart:2000123-45678"]);
    expect(plan).toMatchObject({ calls: [], needsReview: [], synced: [] });
  });

  it("reports each matched order with its items' categories and where each came from", () => {
    const o = order({
      lines: [
        line({ id: "1", productId: "p-ban", name: "Bananas", amount: 300, department: "Grocery" }),
        line({ id: "2", productId: "p-soap", name: "Dish soap", amount: 100, department: "" }),
        line({ id: "3", productId: "p-dog", name: "Dog treats", amount: 200, department: "" }),
        line({ id: "4", productId: "p-x", name: "Mystery", amount: 50, department: "" }),
      ],
    });
    const cfg: SyncConfig = {
      ...config,
      categoryMap: { ...config.categoryMap, products: { "p-dog": "cat-pets" }, keywordRules: [{ contains: "soap", categoryId: "cat-household" }] },
    };
    const plan = buildSyncPlan(exported([o]), [ctx({ amount: -6.5 })], cfg);
    expect(plan.synced).toEqual([{ key: "walmart:2000123-45678", transactionIds: ["t1"] }]);
    expect(plan.orders).toEqual([
      {
        key: "walmart:2000123-45678",
        url: "https://www.walmart.com/orders/2000123-45678",
        orderDate: "2026-11-20",
        transactions: [{ id: "t1", amount: -6.5 }],
        items: [
          { productId: "p-ban", name: "Bananas", amount: 300, categoryId: "cat-groceries", source: "department" },
          { productId: "p-soap", name: "Dish soap", amount: 100, categoryId: "cat-household", source: "keyword" },
          { productId: "p-dog", name: "Dog treats", amount: 200, categoryId: "cat-pets", source: "product" },
          { productId: "p-x", name: "Mystery", amount: 50, categoryId: "cat-shopping", source: "fallback" },
        ],
      },
    ]);
  });
});

describe("checkConfig", () => {
  it("accepts a filled-in config", () => {
    expect(() => checkConfig(config)).not.toThrow();
  });

  it("names the placeholders still left from the example", () => {
    const half = {
      ...config,
      categoryMap: { ...config.categoryMap, departments: { "0:976759": "<Groceries id>" }, tipCategoryId: "<Groceries id>" },
      tagIds: { walmart: "tag-1", samsclub: "<Sam's Sync tag id>" },
    };
    expect(() => checkConfig(half)).toThrow(/<Groceries id>.*<Sam's Sync tag id>/);
  });
});
