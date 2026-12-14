import { readFileSync } from "node:fs";
import { parseOrder, parsePurchaseHistory } from "../src/retailers/orchestra";

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/orchestra/${name}.json`, import.meta.url), "utf8"));

describe("parseOrder", () => {
  it("reads a Walmart delivery order with tip, fees and card payment", () => {
    const order = parseOrder("walmart", fixture("walmart-delivery-tip-fees"));
    expect(order).toMatchObject({
      retailer: "walmart",
      id: "2000000-00000001",
      url: "https://www.walmart.com/orders/200000000000001",
      kind: "purchase",
      channel: "online",
      orderDate: "2026-07-07",
      tax: 290,
      fees: 100,
      tip: 400,
      discounts: 0,
      total: 5623,
      payments: [{ method: "card", amount: 5623 }],
    });
    expect(order.lines).toHaveLength(9);
    expect(order.lines[0]).toEqual({
      id: "0-0-0",
      productId: "9000000033",
      name: "Product 1",
      quantity: 12,
      amount: 768,
      department: "0:5440:202073:7213277:2177591",
    });
  });

  it("skips unavailable items and keeps returned ones (they were charged)", () => {
    const order = parseOrder("samsclub", fixture("sams-returned-and-unavailable"));
    const itemTotal = order.lines.reduce((s, l) => s + l.amount, 0);
    expect(itemTotal).toBe(12568); // $117.24 regular + $8.44 returned; $16.66 unavailable excluded
    expect(order).toMatchObject({
      url: "https://www.samsclub.com/en/orders/200000000000007",
      tax: 395,
      tip: 712,
      discounts: 0, // the $7 promotion is already inside the line prices
      total: 13675,
      payments: [{ method: "card", amount: 13675 }],
    });
  });

  it("leaves out returned items when the order total already excludes them", () => {
    const raw = fixture("sams-returned-and-unavailable");
    raw.data.order.priceDetails.grandTotal.value = 121.19; // $129.63 less the $8.44 returned item
    raw.data.order.paymentMethods[0].displayValues = ["$128.31"];
    const order = parseOrder("samsclub", raw);
    expect(order.lines.reduce((s, l) => s + l.amount, 0)).toBe(11724);
    expect(order).toMatchObject({ discounts: 0, total: 12831 });
  });

  it("keeps an order-level promotion when the line prices don't include it", () => {
    const raw = fixture("walmart-delivery-tip-fees");
    raw.data.order.priceDetails.discounts = [{ label: "Promotion", value: -1 }];
    raw.data.order.priceDetails.grandTotal.value = 51.23;
    raw.data.order.paymentMethods[0].displayValues = ["$55.23"];
    expect(parseOrder("walmart", raw)).toMatchObject({ discounts: -100, total: 5523 });
  });

  it("keeps the part of the promotions the line prices don't already include", () => {
    const raw = fixture("walmart-delivery-tip-fees");
    raw.data.order.priceDetails.discounts = [{ label: "Promotion", value: -17 }];
    raw.data.order.priceDetails.grandTotal.value = 49.23; // $3 of the $17 is still to come off
    raw.data.order.paymentMethods[0].displayValues = ["$53.23"];
    expect(parseOrder("walmart", raw)).toMatchObject({ discounts: -300, total: 5323 });
  });

  it("refuses a gap bigger than the promotions can explain", () => {
    const raw = fixture("walmart-delivery-tip-fees");
    raw.data.order.priceDetails.discounts = [{ label: "Promotion", value: -1 }];
    raw.data.order.priceDetails.grandTotal.value = 50;
    expect(() => parseOrder("walmart", raw)).toThrow(/doesn't add up/);
  });

  it("refuses an order whose parts don't add up to its total", () => {
    const raw = fixture("walmart-delivery-tip-fees");
    raw.data.order.priceDetails.grandTotal.value = 60;
    expect(() => parseOrder("walmart", raw)).toThrow(
      "Order 2000000-00000001 doesn't add up: items $48.33 + tax $2.90 + fees $1.00 (promotions $0.00) ≠ total $60.00 [item groups: REGULAR $48.33]",
    );
  });

  it("leaves payments out when the amount is missing, so matching uses total + tip", () => {
    const order = parseOrder("samsclub", fixture("sams-no-payment-amount"));
    expect(order.payments).toBeUndefined();
    expect(order.total).toBe(5890); // $56.10 + $2.80 tip
  });

  it("reads an in-store receipt", () => {
    const order = parseOrder("walmart", fixture("walmart-in-store"));
    expect(order).toMatchObject({ channel: "instore", orderDate: "2025-11-05", total: 10000 });
    expect(order.payments).toBeUndefined();
    expect(order.lines.every((l) => l.department === "")).toBe(true);
  });

  it("tells card payments apart from gift cards, EBT and Walmart Cash", () => {
    const raw = fixture("walmart-delivery-tip-fees");
    raw.data.order.paymentMethods = [
      { paymentType: "GIFTCARD", displayValues: ["$20.00"] },
      { paymentType: "EBT_SNAP", displayValues: ["$10.00"] },
      { paymentType: "WALMART_CASH", displayValues: ["$1.23"] },
      { paymentType: "DEBITCARD", displayValues: ["$25.00"] },
    ];
    expect(parseOrder("walmart", raw).payments).toEqual([
      { method: "giftcard", amount: 2000 },
      { method: "ebt", amount: 1000 },
      { method: "rewards", amount: 123 },
      { method: "card", amount: 2500 },
    ]);
  });

  it.each([
    ["walmart", "walmart-three-shipments", 6438],
    ["samsclub", "sams-promo-fees-tip", 23686],
    ["samsclub", "sams-in-club", 427],
  ] as const)("parses and balances captured order %s/%s", (retailer, name, total) => {
    expect(parseOrder(retailer, fixture(name)).total).toBe(total);
  });
});

describe("parsePurchaseHistory", () => {
  it("lists order references and the next page cursor", () => {
    const page = parsePurchaseHistory(fixture("sams-history"), "2026-04-04");
    expect(page.orders).toHaveLength(10);
    expect(page.orders[8]).toEqual({ id: "200000000000908", isInStore: true, orderDate: "2026-06-09" });
    expect(page.nextCursor).toBe("cursor-2");
  });

  it("keeps paging while any order on the page is inside the window, even if the list is out of order", () => {
    // Walmart lists active orders first: 12-05, 12-10, 12-06, 12-04, 12-04
    const page = parsePurchaseHistory(fixture("walmart-history"), "2026-07-08");
    expect(page.orders.map((o) => o.orderDate)).toEqual(["2026-07-08", "2026-07-13", "2026-07-09"]);
    expect(page.nextCursor).toBe("cursor-2");
  });

  it("stops paging once a whole page is older than the window", () => {
    const page = parsePurchaseHistory(fixture("walmart-history"), "2026-07-14");
    expect(page).toEqual({ orders: [], nextCursor: null });
  });
});

describe("parsePurchaseHistory errors", () => {
  it("reports the site's own error when the history comes back empty", () => {
    const response = { data: { purchaseHistory: null }, errors: [{ message: "PersistedQueryNotFound" }] };
    expect(() => parsePurchaseHistory(response as never, "2026-04-04")).toThrow(
      "order history came back empty (PersistedQueryNotFound)",
    );
  });
});
