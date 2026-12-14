import type { Cents, IsoDate, Order, Retailer, Transaction } from "./types";

/** Bank descriptors vary: "WAL-MART #1234", "WM SUPERCENTER", "Walmart.com", "SAMS CLUB #6612", "Sam's Club". */
const MERCHANT: Record<Retailer, RegExp> = {
  walmart: /wal-?mart|\bwm supercenter\b/i,
  samsclub: /sam'?s ?club/i,
};
const WINDOW_BEFORE_DAYS = 2;
const WINDOW_AFTER_DAYS = 10;

function daysBetween(from: IsoDate, to: IsoDate): number {
  return (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
}

export interface Allocation {
  transactionId: string;
  /** Positive cents of the order this transaction covers. */
  charged: Cents;
  /** Lines covered by this transaction, when the charge is one shipment. Absent = whole order. */
  lineIds?: string[];
}
export interface Match {
  order: Order;
  allocations: Allocation[];
}
export interface Review {
  order: Order;
  reason: string;
  candidateIds: string[];
}
export interface MatchOptions {
  syncTagIds: string[];
  accountIds?: string[];
}

/** The amount that reached the card: the card payments when the retailer gives a breakdown, else the total. */
function cardCharged(order: Order): Cents {
  if (!order.payments) return order.total;
  return order.payments.filter((p) => p.method === "card").reduce((s, p) => s + p.amount, 0);
}

export function matchOrders(
  orders: Order[],
  transactions: Transaction[],
  opts: MatchOptions,
): { matches: Match[]; needsReview: Review[] } {
  const syncTags = new Set(opts.syncTagIds);
  const eligible = transactions.filter(
    (t) =>
      !t.tagIds.some((id) => syncTags.has(id)) && (!opts.accountIds || opts.accountIds.includes(t.accountId)),
  );
  const matches: Match[] = [];
  const needsReview: Review[] = [];
  for (const order of orders) {
    const charged = cardCharged(order);
    if (charged === 0) continue; // nothing hit a card, so there is no transaction to annotate
    const sign = order.kind === "refund" ? 1 : -1;
    const pool = eligible.filter((t) => {
      const offset = daysBetween(order.orderDate, t.date);
      return (
        MERCHANT[order.retailer].test(t.merchantName) &&
        offset >= -WINDOW_BEFORE_DAYS &&
        offset <= WINDOW_AFTER_DAYS &&
        Math.sign(t.amount) === sign
      );
    });
    const withAmount = (cents: Cents) => pool.filter((t) => t.amount === sign * cents);

    const whole = withAmount(charged);
    if (whole.length > 1) {
      needsReview.push({ order, reason: "multiple candidate transactions", candidateIds: whole.map((t) => t.id) });
      continue;
    }
    if (whole.length === 1) {
      matches.push({ order, allocations: [{ transactionId: whole[0]!.id, charged }] });
      continue;
    }

    const perShipment = matchShipments(order, withAmount);
    if (perShipment) {
      matches.push({ order, allocations: perShipment });
      continue;
    }

    const combos = chargeCombinations(pool, charged);
    if (combos.length === 1) {
      matches.push({
        order,
        allocations: combos[0]!.map((t) => ({ transactionId: t.id, charged: Math.abs(t.amount) })),
      });
      continue;
    }
    if (combos.length > 1) {
      const ids = new Set(combos.flat().map((t) => t.id));
      const candidateIds = pool.filter((t) => ids.has(t.id)).map((t) => t.id);
      needsReview.push({ order, reason: "multiple candidate transactions", candidateIds });
      continue;
    }

    needsReview.push({ order, reason: "no matching transaction", candidateIds: [] });
  }

  // A transaction claimed by two orders means at least one match is wrong: let the user decide.
  const claims = new Map<string, number>();
  for (const m of matches) for (const a of m.allocations) claims.set(a.transactionId, (claims.get(a.transactionId) ?? 0) + 1);
  const isContested = (m: Match) => m.allocations.some((a) => claims.get(a.transactionId)! > 1);
  for (const m of matches.filter(isContested)) {
    needsReview.push({
      order: m.order,
      reason: "transaction also matches another order",
      candidateIds: m.allocations.map((a) => a.transactionId),
    });
  }
  return { matches: matches.filter((m) => !isContested(m)), needsReview };
}

/** One charge per shipment, each found exactly once and no charge used twice. */
function matchShipments(order: Order, withAmount: (c: Cents) => Transaction[]): Allocation[] | undefined {
  if (!order.shipments || order.shipments.length < 2) return undefined;
  const allocations: Allocation[] = [];
  for (const shipment of order.shipments) {
    const hits = withAmount(shipment.charged);
    if (hits.length !== 1) return undefined;
    allocations.push({ transactionId: hits[0]!.id, charged: shipment.charged, lineIds: shipment.lineIds });
  }
  const ids = new Set(allocations.map((a) => a.transactionId));
  return ids.size === allocations.length ? allocations : undefined;
}

const MAX_COMBINED_CHARGES = 3;

/** Every set of 2..3 transactions from the pool whose amounts add up to the charged total. */
function chargeCombinations(pool: Transaction[], charged: Cents): Transaction[][] {
  const parts = pool.filter((t) => Math.abs(t.amount) < charged);
  const found: Transaction[][] = [];
  const walk = (start: number, picked: Transaction[], sum: Cents) => {
    if (picked.length >= 2 && sum === charged) found.push(picked);
    if (picked.length === MAX_COMBINED_CHARGES) return;
    for (let i = start; i < parts.length; i++) {
      const t = parts[i]!;
      const next = sum + Math.abs(t.amount);
      if (next <= charged) walk(i + 1, [...picked, t], next);
    }
  };
  walk(0, [], 0);
  return found;
}
