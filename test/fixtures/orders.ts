import type { Order, OrderLine, Transaction } from "../../src/core/types";

export function line(p: Partial<OrderLine> & Pick<OrderLine, "id" | "amount">): OrderLine {
  return { productId: `p-${p.id}`, name: `Item ${p.id}`, quantity: 1, department: "Grocery", ...p };
}

export function order(p: Partial<Order> = {}): Order {
  const lines = p.lines ?? [line({ id: "1", name: "Bananas", quantity: 2, amount: 124 })];
  const tax = p.tax ?? 0;
  const tip = p.tip ?? 0;
  const fees = p.fees ?? 0;
  const discounts = p.discounts ?? 0;
  return {
    retailer: "walmart",
    id: "2000123-45678",
    url: "https://www.walmart.com/orders/2000123-45678",
    kind: "purchase",
    channel: "online",
    orderDate: "2026-11-20",
    tax,
    tip,
    fees,
    discounts,
    total: lines.reduce((s, l) => s + l.amount, 0) + tax + tip + fees + discounts,
    ...p,
    lines,
  };
}

export function txn(p: Partial<Transaction> = {}): Transaction {
  return {
    id: "t1",
    accountId: "card-1",
    merchantName: "Walmart",
    amount: -124,
    date: "2026-11-21",
    categoryId: "cat-shopping",
    notes: "",
    tagIds: [],
    ...p,
  };
}
