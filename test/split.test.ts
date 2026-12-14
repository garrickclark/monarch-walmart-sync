import { planSplits, type CategoryMap } from "../src/core/split";
import { line, order } from "./fixtures/orders";

const map: CategoryMap = {
  departments: { Grocery: "cat-groceries", Household: "cat-household", Electronics: "cat-electronics" },
  products: {},
  keywordRules: [],
  tipCategoryId: "cat-delivery",
};

describe("planSplits", () => {
  it("recategorizes instead of splitting when everything is one category", () => {
    const o = order({ lines: [line({ id: "1", amount: 300 }), line({ id: "2", amount: 200 })], tax: 40 });
    expect(planSplits(o, 540, map, "cat-shopping")).toEqual({ kind: "recategorize", categoryId: "cat-groceries" });
  });

  it("splits by category and spreads tax in proportion to price", () => {
    const o = order({
      lines: [
        line({ id: "1", amount: 300, department: "Grocery" }),
        line({ id: "2", amount: 100, department: "Household" }),
      ],
      tax: 40,
    });
    expect(planSplits(o, 440, map, "cat-shopping")).toEqual({
      kind: "split",
      lines: [
        { categoryId: "cat-groceries", amount: 330 },
        { categoryId: "cat-household", amount: 110 },
      ],
    });
  });

  it("puts rounding leftovers on the largest line so splits sum exactly", () => {
    const o = order({
      lines: [
        line({ id: "1", amount: 101, department: "Grocery" }),
        line({ id: "2", amount: 100, department: "Household" }),
        line({ id: "3", amount: 100, department: "Electronics" }),
      ],
      tax: 10,
    });
    expect(planSplits(o, 311, map, "cat-shopping")).toEqual({
      kind: "split",
      lines: [
        { categoryId: "cat-groceries", amount: 105 },
        { categoryId: "cat-household", amount: 103 },
        { categoryId: "cat-electronics", amount: 103 },
      ],
    });
  });

  it("gives the delivery tip its own line and spreads fees like tax", () => {
    const o = order({
      lines: [
        line({ id: "1", amount: 300, department: "Grocery" }),
        line({ id: "2", amount: 100, department: "Household" }),
      ],
      fees: 40,
      tip: 500,
    });
    expect(planSplits(o, 940, map, "cat-shopping")).toEqual({
      kind: "split",
      lines: [
        { categoryId: "cat-groceries", amount: 330 },
        { categoryId: "cat-household", amount: 110 },
        { categoryId: "cat-delivery", amount: 500 },
      ],
    });
  });

  it("never writes $0 split lines: a tiny charge goes to its one non-zero category", () => {
    const o = order({
      lines: [
        line({ id: "1", amount: 2000, department: "Electronics" }),
        line({ id: "2", amount: 800, department: "Grocery" }),
        line({ id: "3", amount: 600, department: "Household" }),
      ],
    });
    expect(planSplits(o, 1, map, "cat-shopping")).toEqual({ kind: "recategorize", categoryId: "cat-electronics" });
  });

  it("recategorizes when the tip shares the items' only category", () => {
    const o = order({ lines: [line({ id: "1", amount: 300, department: "Grocery" })], tip: 100 });
    expect(planSplits(o, 400, { ...map, tipCategoryId: "cat-groceries" }, "cat-shopping")).toEqual({
      kind: "recategorize",
      categoryId: "cat-groceries",
    });
  });

  it("folds the tip into the item line of the same category", () => {
    const o = order({
      lines: [
        line({ id: "1", amount: 300, department: "Grocery" }),
        line({ id: "2", amount: 100, department: "Household" }),
      ],
      tip: 500,
    });
    expect(planSplits(o, 900, { ...map, tipCategoryId: "cat-groceries" }, "cat-shopping")).toEqual({
      kind: "split",
      lines: [
        { categoryId: "cat-groceries", amount: 800 },
        { categoryId: "cat-household", amount: 100 },
      ],
    });
  });

  it("scales the split down when only part of the order hit the card", () => {
    const o = order({
      lines: [
        line({ id: "1", amount: 600, department: "Grocery" }),
        line({ id: "2", amount: 200, department: "Household" }),
      ],
      payments: [
        { method: "giftcard", amount: 400 },
        { method: "card", amount: 400 },
      ],
    });
    expect(planSplits(o, 400, map, "cat-shopping")).toEqual({
      kind: "split",
      lines: [
        { categoryId: "cat-groceries", amount: 300 },
        { categoryId: "cat-household", amount: 100 },
      ],
    });
  });

  it("prefers remembered product categories over the department map", () => {
    const o = order({
      lines: [
        line({ id: "1", productId: "dog-food", amount: 300, department: "Grocery" }),
        line({ id: "2", amount: 100, department: "Grocery" }),
      ],
    });
    const withOverride = { ...map, products: { "dog-food": "cat-pets" } };
    expect(planSplits(o, 400, withOverride, "cat-shopping")).toEqual({
      kind: "split",
      lines: [
        { categoryId: "cat-pets", amount: 300 },
        { categoryId: "cat-groceries", amount: 100 },
      ],
    });
  });

  it("falls back to the transaction's category for unmapped departments", () => {
    const o = order({ lines: [line({ id: "1", amount: 300, department: "Seasonal" })] });
    expect(planSplits(o, 300, map, "cat-shopping")).toEqual({ kind: "recategorize", categoryId: "cat-shopping" });
  });

  it("spreads order-level promotions across categories like tax", () => {
    const o = order({
      lines: [
        line({ id: "1", amount: 300, department: "Grocery" }),
        line({ id: "2", amount: 100, department: "Household" }),
      ],
      discounts: -40,
    });
    expect(planSplits(o, 360, map, "cat-shopping")).toEqual({
      kind: "split",
      lines: [
        { categoryId: "cat-groceries", amount: 270 },
        { categoryId: "cat-household", amount: 90 },
      ],
    });
  });

  it("maps Walmart category paths by their longest mapped prefix", () => {
    const o = order({
      lines: [
        line({ id: "1", amount: 300, department: "0:976759:976782:1044077" }), // Food > Snacks > …
        line({ id: "2", amount: 100, department: "0:976759:976794:4879140" }), // Food > other
        line({ id: "3", amount: 50, department: "0:9767590:1" }), // different top level, shares digits only
      ],
    });
    const byPath = {
      ...map,
      departments: { "0:976759": "cat-groceries", "0:976759:976782": "cat-snacks" },
    };
    expect(planSplits(o, 450, byPath, "cat-shopping")).toEqual({
      kind: "split",
      lines: [
        { categoryId: "cat-snacks", amount: 300 },
        { categoryId: "cat-groceries", amount: 100 },
        { categoryId: "cat-shopping", amount: 50 },
      ],
    });
  });

  it("uses keyword rules on item names when there is no category data", () => {
    const o = order({
      retailer: "samsclub",
      lines: [
        line({ id: "1", name: "Member's Mark Paper Towels, 12 ct", amount: 2000, department: "" }),
        line({ id: "2", name: "Kirkland-free BANANAS 3 lb", amount: 150, department: "" }),
        line({ id: "3", name: "Rotisserie chicken", amount: 500, department: "" }),
        line({ id: "4", name: "Paper plates", productId: "plates", amount: 600, department: "" }),
      ],
    });
    const withRules = {
      ...map,
      products: { plates: "cat-party" },
      keywordRules: [
        { contains: "paper", categoryId: "cat-household" },
        { contains: "banana", categoryId: "cat-groceries" },
      ],
    };
    expect(planSplits(o, 3250, withRules, "cat-shopping")).toEqual({
      kind: "split",
      lines: [
        { categoryId: "cat-household", amount: 2000 },
        { categoryId: "cat-groceries", amount: 150 },
        { categoryId: "cat-shopping", amount: 500 },
        { categoryId: "cat-party", amount: 600 },
      ],
    });
  });
});
