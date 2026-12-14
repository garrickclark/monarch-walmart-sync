import { upsertNoteBlock } from "../src/core/notes";
import { line, order } from "./fixtures/orders";

describe("upsertNoteBlock", () => {
  it("writes the item block into empty notes", () => {
    const o = order({
      lines: [
        line({ id: "1", name: "Bananas", quantity: 2, amount: 124 }),
        line({ id: "2", name: "Paper towels 6pk", amount: 897 }),
      ],
      tax: 71,
      tip: 500,
    });
    expect(upsertNoteBlock("", o)).toBe(
      [
        "— Walmart sync — Order #2000123-45678 · https://www.walmart.com/orders/2000123-45678",
        "2× Bananas  $1.24",
        "1× Paper towels 6pk  $8.97",
        "Tax $0.71 · Tip $5.00",
      ].join("\n"),
    );
  });

  it("keeps the user's own notes above the block", () => {
    const result = upsertNoteBlock("Birthday party supplies", order());
    expect(result).toBe(
      [
        "Birthday party supplies",
        "",
        "— Walmart sync — Order #2000123-45678 · https://www.walmart.com/orders/2000123-45678",
        "2× Bananas  $1.24",
        "Tax $0.00",
      ].join("\n"),
    );
  });

  it("replaces only its own block on re-sync", () => {
    const first = upsertNoteBlock("Birthday party supplies", order());
    const updated = order({ lines: [line({ id: "1", name: "Apples", quantity: 3, amount: 300 })] });
    expect(upsertNoteBlock(first, updated)).toBe(
      [
        "Birthday party supplies",
        "",
        "— Walmart sync — Order #2000123-45678 · https://www.walmart.com/orders/2000123-45678",
        "3× Apples  $3.00",
        "Tax $0.00",
      ].join("\n"),
    );
  });

  it("labels Sam's Club refunds and shows fees", () => {
    const o = order({
      retailer: "samsclub",
      kind: "refund",
      id: "SC-99",
      url: "https://www.samsclub.com/orders/SC-99",
      lines: [line({ id: "1", name: "Rotisserie chicken", amount: 498 })],
      tax: 0,
      fees: 199,
    });
    expect(upsertNoteBlock("", o)).toBe(
      [
        "— Sam's sync — Refund · Order #SC-99 · https://www.samsclub.com/orders/SC-99",
        "1× Rotisserie chicken  $4.98",
        "Tax $0.00 · Fees $1.99",
      ].join("\n"),
    );
  });
});
