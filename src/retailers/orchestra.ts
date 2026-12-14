/**
 * Parser for Walmart's "orchestra" GraphQL responses, shared by walmart.com and samsclub.com.
 * Only reads the fields it needs; everything else in the (large) response is ignored.
 */
import { formatCents } from "../core/money";
import type { Cents, IsoDate, Order, OrderLine, Payment, PaymentMethod, Retailer } from "../core/types";

interface Money {
  value?: number | null;
}
interface RawItem {
  quantity?: number;
  productInfo?: { usItemId?: string; name?: string; categoryPathId?: string | null };
  priceInfo?: { linePrice?: Money | null };
}
interface RawGroup {
  categories?: { type?: string; items?: RawItem[] }[];
}
interface RawOrder {
  id: string;
  displayId?: string;
  type?: string;
  orderDate: string;
  priceDetails?: {
    taxTotal?: Money | null;
    grandTotal?: Money | null;
    driverTip?: Money | null;
    fees?: Money[];
    discounts?: Money[];
  };
  paymentMethods?: { paymentType?: string; displayValues?: string[] | null }[];
  [groups: `groups${string}`]: RawGroup[] | undefined;
}

const ORDER_URL: Record<Retailer, string> = {
  walmart: "https://www.walmart.com/orders/",
  samsclub: "https://www.samsclub.com/en/orders/",
};
export const orderUrl = (retailer: Retailer, rawOrderId: string) => ORDER_URL[retailer] + rawOrderId;

export class OrderParseError extends Error {}

const cents = (m: Money | null | undefined): Cents => Math.round((m?.value ?? 0) * 100);

export function parseOrder(retailer: Retailer, response: { data: { order: RawOrder } }): Order {
  const raw = response.data.order;
  const pd = raw.priceDetails ?? {};

  let lines: OrderLine[] = [];
  const returned = new Set<string>(); // ids of lines in RETURNED groups
  const byType = new Map<string, Cents>(); // every category type, for diagnosing totals that don't add up
  const groups = Object.keys(raw).filter((k) => k.startsWith("groups")).flatMap((k) => raw[k as `groups${string}`] ?? []);
  groups.forEach((g, gi) =>
    (g.categories ?? []).forEach((c, ci) => {
      const type = c.type ?? "UNKNOWN";
      for (const i of c.items ?? []) byType.set(type, (byType.get(type) ?? 0) + cents(i.priceInfo?.linePrice));
      // Out-of-stock items are listed but never charged. RETURNED items were charged (the refund is separate).
      if (c.type === "UNAVAILABLE") return;
      (c.items ?? []).forEach((i, ii) => {
        if (c.type === "RETURNED") returned.add(`${gi}-${ci}-${ii}`);
        lines.push({
          id: `${gi}-${ci}-${ii}`,
          productId: i.productInfo?.usItemId ?? "",
          name: i.productInfo?.name ?? "",
          quantity: i.quantity ?? 1,
          amount: cents(i.priceInfo?.linePrice),
          department: i.productInfo?.categoryPathId ?? "",
        });
      });
    }),
  );

  const tax = cents(pd.taxTotal);
  const tip = cents(pd.driverTip);
  const fees = (pd.fees ?? []).reduce((s, f) => s + cents(f), 0);
  const grandTotal = cents(pd.grandTotal);
  const total = grandTotal + tip;

  // Promotions may be already inside the line prices, not at all, or partly (some per-item, some not):
  // whatever gap remains between the parts and the total is the share still to come off, as long as
  // the promotions can explain it. Returned items count toward the total on some orders (refunded
  // separately) and are already taken out on others: try with them, then without.
  const promotions = (pd.discounts ?? []).reduce((s, d) => s + cents(d), 0);
  const gapWith = (ls: OrderLine[]) => grandTotal - (ls.reduce((s, l) => s + l.amount, 0) + tax + fees);
  const fits = (gap: Cents) => gap <= 0 && gap >= promotions;
  const kept = lines.filter((l) => !returned.has(l.id));
  if (!fits(gapWith(lines)) && returned.size && fits(gapWith(kept))) lines = kept;
  const discounts: Cents = gapWith(lines);
  if (!fits(discounts)) {
    const itemTotal = lines.reduce((s, l) => s + l.amount, 0);
    throw new OrderParseError(
      `Order ${raw.displayId ?? raw.id} doesn't add up: items ${formatCents(itemTotal)} + tax ${formatCents(tax)} + fees ${formatCents(fees)}` +
        ` (promotions ${formatCents(promotions)}) ≠ total ${formatCents(grandTotal)}` +
        ` [item groups: ${[...byType].map(([t, c]) => `${t} ${formatCents(c)}`).join(", ")}]`,
    );
  }
  const payments = parsePayments(raw.paymentMethods ?? []);

  return {
    retailer,
    id: raw.displayId ?? raw.id,
    url: orderUrl(retailer, raw.id),
    kind: "purchase",
    channel: raw.type === "IN_STORE" ? "instore" : "online",
    orderDate: raw.orderDate.slice(0, 10),
    lines,
    tax,
    tip,
    fees,
    discounts,
    total,
    ...(payments && { payments }),
  };
}

/** Only CREDITCARD and DEBITCARD were seen in captures; the other type names are best guesses. */
function paymentMethod(type: string): PaymentMethod {
  if (type === "CREDITCARD" || type === "DEBITCARD") return "card";
  if (/GIFT/.test(type)) return "giftcard";
  if (/EBT|SNAP/.test(type)) return "ebt";
  if (/CASH|REWARD/.test(type)) return "rewards";
  return "other";
}

/** Undefined when any amount is missing: the caller then falls back to total + tip. */
function parsePayments(methods: NonNullable<RawOrder["paymentMethods"]>): Payment[] | undefined {
  const payments: Payment[] = [];
  for (const p of methods) {
    const text = p.displayValues?.[0];
    if (!text) return undefined;
    payments.push({ method: paymentMethod(p.paymentType ?? ""), amount: Math.round(Number(text.replace(/[$,]/g, "")) * 100) });
  }
  return payments.length ? payments : undefined;
}

export interface OrderRef {
  id: string;
  isInStore: boolean;
  orderDate: IsoDate;
}

interface RawHistory {
  errors?: { message?: string }[];
  data: {
    purchaseHistory: null | {
      orders?: { id: string; isInStore?: boolean; orderDate: string }[];
      pageInfo?: { nextPageCursor?: string | null };
    };
  };
}

/**
 * One page of order history, keeping orders on or after `since`.
 * The list isn't strictly by date (active orders come first), so paging only stops
 * when a whole page falls before `since`.
 */
export function parsePurchaseHistory(response: RawHistory, since: IsoDate): { orders: OrderRef[]; nextCursor: string | null } {
  const ph = response.data?.purchaseHistory;
  if (!ph) {
    const reasons = (response.errors ?? []).map((e) => e.message).filter(Boolean).join("; ");
    throw new Error(`order history came back empty (${reasons || "no error given"})`);
  }
  const orders = (ph.orders ?? [])
    .map((o) => ({ id: o.id, isInStore: o.isInStore ?? false, orderDate: o.orderDate.slice(0, 10) }))
    .filter((o) => o.orderDate >= since);
  return { orders, nextCursor: orders.length ? (ph.pageInfo?.nextPageCursor ?? null) : null };
}
