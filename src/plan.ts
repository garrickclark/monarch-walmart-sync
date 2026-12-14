/**
 * Turns an extension export plus Monarch connector transactions into the connector calls to make.
 * Pure: /walmart-sync runs it through tools/plan-cli.ts and makes the calls itself.
 */
import { matchOrders } from "./core/match";
import { upsertNoteBlock } from "./core/notes";
import { planSplits, resolveCategory, type CategoryMap, type CategorySource } from "./core/split";
import type { Order, Retailer, Transaction } from "./core/types";
import { orderUrl } from "./retailers/orchestra";

export const EXPORT_VERSION = 1;

export interface SyncConfig {
  categoryMap: CategoryMap;
  tagIds: Record<Retailer, string>;
  accountIds?: string[];
}

/** A transaction as the Monarch connector's GetTransactions returns it (amount in signed dollars). */
export interface ConnectorTransaction {
  id: string;
  date: string;
  pending: boolean;
  merchant: string;
  amount: number;
  category_id: string;
  account_id: string;
  is_split: boolean;
  /** Set on a split piece: the transaction it was split from. Pieces are never matched themselves. */
  original_transaction_id?: string | null;
  /** Present only with include_details. */
  notes?: string | null;
  tag_ids?: string[];
}

export interface OrderExport {
  version: number;
  exportedAt: string;
  since: string;
  orders: Order[];
  problems: { retailer: Retailer; orderId: string; reason: string }[];
}

export type ConnectorCall =
  | { tool: "UpdateTransaction"; args: { transaction_id: string; category_id?: string; notes: string; tag_ids: string[] } }
  | { tool: "UpdateTransactionSplits"; args: { transaction_id: string; splits: string } };

export interface OrderSummary {
  /** "<retailer>:<order id>", the key used in the synced-orders file. */
  key: string;
  url: string;
  orderDate: string;
  transactions: { id: string; amount: number }[];
  items: { productId: string; name: string; amount: number; categoryId: string; source: CategorySource }[];
}

export interface SyncPlan {
  needDetails: string[];
  /** Matched orders, for the preview. */
  orders: OrderSummary[];
  /** What to add to the synced-orders file once every call has succeeded. */
  synced: { key: string; transactionIds: string[] }[];
  calls: ConnectorCall[];
  needsReview: { retailer: Retailer; orderId: string; url: string; reason: string; candidateIds: string[] }[];
}

const toTransaction = (t: ConnectorTransaction): Transaction => ({
  id: t.id,
  accountId: t.account_id,
  merchantName: t.merchant,
  amount: Math.round(t.amount * 100),
  date: t.date,
  categoryId: t.category_id,
  notes: t.notes ?? "",
  tagIds: t.tag_ids ?? [],
});

/** Refuses a config that still has `<...>` placeholders from sync-config.example.json, naming each one. */
export function checkConfig(config: SyncConfig): void {
  const left = new Set<string>();
  const walk = (v: unknown) => {
    if (typeof v === "string" && /^<.*>$/.test(v)) left.add(v);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(config.categoryMap);
  walk(config.tagIds);
  if (left.size) throw new Error(`config still has placeholders to fill in: ${[...left].join(", ")}`);
}

export const orderKey = (o: Pick<Order, "retailer" | "id">) => `${o.retailer}:${o.id}`;

/**
 * Combines several exports (e.g. one per retailer, from the popup's per-site buttons) into one. The newest
 * export wins for an order it contains; a problem is dropped once any export read that order successfully.
 */
export function mergeExports(exports: OrderExport[]): OrderExport {
  for (const e of exports) {
    if (e.version !== EXPORT_VERSION) throw new Error(`Unsupported export version ${e.version}; expected ${EXPORT_VERSION}`);
  }
  const newestFirst = [...exports].sort((a, b) => b.exportedAt.localeCompare(a.exportedAt));
  const orders = new Map<string, Order>();
  const problems = new Map<string, OrderExport["problems"][number]>();
  for (const e of newestFirst) {
    for (const o of e.orders) if (!orders.has(orderKey(o))) orders.set(orderKey(o), o);
    for (const p of e.problems) {
      const key = orderKey({ retailer: p.retailer, id: p.orderId });
      if (!problems.has(key)) problems.set(key, p);
    }
  }
  for (const key of orders.keys()) problems.delete(key);
  return {
    version: EXPORT_VERSION,
    exportedAt: newestFirst[0]?.exportedAt ?? "",
    since: exports.map((e) => e.since).sort()[0] ?? "",
    orders: [...orders.values()],
    problems: [...problems.values()],
  };
}

export function buildSyncPlan(
  exp: OrderExport,
  transactions: ConnectorTransaction[],
  config: SyncConfig,
  /** Order keys already synced in earlier runs. */
  syncedKeys: string[] = [],
): SyncPlan {
  if (exp.version !== EXPORT_VERSION) throw new Error(`Unsupported export version ${exp.version}; expected ${EXPORT_VERSION}`);
  const byId = new Map(transactions.map((t) => [t.id, t]));
  // Pending ones get new IDs when they post; split pieces belong to a parent that is matched instead.
  const posted = transactions.filter((t) => !t.pending && !t.original_transaction_id);
  const done = new Set(syncedKeys);
  const matched = matchOrders(exp.orders.filter((o) => !done.has(orderKey(o))), posted.map(toTransaction), {
    syncTagIds: Object.values(config.tagIds),
    ...(config.accountIds && { accountIds: config.accountIds }),
  });
  const needsReview: SyncPlan["needsReview"] = exp.problems.map((p) => ({
    retailer: p.retailer,
    orderId: p.orderId,
    url: orderUrl(p.retailer, p.orderId),
    reason: `couldn't read order: ${p.reason}`,
    candidateIds: [],
  }));
  needsReview.push(...matched.needsReview.map((r) => ({
    retailer: r.order.retailer,
    orderId: r.order.id,
    url: r.order.url,
    reason: r.reason,
    candidateIds: r.candidateIds,
  })));
  const matches = matched.matches.filter((m) => {
    const handSplit = m.allocations.filter((a) => byId.get(a.transactionId)!.is_split);
    if (!handSplit.length) return true;
    needsReview.push({
      retailer: m.order.retailer,
      orderId: m.order.id,
      url: m.order.url,
      reason: "already split by hand",
      candidateIds: handSplit.map((a) => a.transactionId),
    });
    return false;
  });
  // Notes and tags only come with include_details: never write over notes we haven't seen.
  const needDetails = matches
    .flatMap((m) => m.allocations.map((a) => byId.get(a.transactionId)!))
    .filter((t) => t.notes === undefined || t.tag_ids === undefined)
    .map((t) => t.id);
  if (needDetails.length) return { needDetails, orders: [], synced: [], calls: [], needsReview };

  const orders: OrderSummary[] = matches.map((m) => {
    const fallback = byId.get(m.allocations[0]!.transactionId)!.category_id;
    return {
      key: orderKey(m.order),
      url: m.order.url,
      orderDate: m.order.orderDate,
      transactions: m.allocations.map((a) => ({ id: a.transactionId, amount: byId.get(a.transactionId)!.amount })),
      items: m.order.lines.map((l) => ({
        productId: l.productId,
        name: l.name,
        amount: l.amount,
        ...resolveCategory(l, config.categoryMap, fallback),
      })),
    };
  });
  const synced = orders.map((o) => ({ key: o.key, transactionIds: o.transactions.map((t) => t.id) }));

  const calls: ConnectorCall[] = [];
  for (const m of matches) {
    // Walmart often charges the driver tip on its own: that charge is the tip, the others are the goods.
    const tipCharged = m.allocations.length > 1 && m.order.tip > 0 && m.allocations.some((a) => a.charged === m.order.tip);
    const goods: Order = tipCharged ? { ...m.order, tip: 0, total: m.order.total - m.order.tip } : m.order;
    for (const a of m.allocations) {
      const t = byId.get(a.transactionId)!;
      const syncTag = config.tagIds[m.order.retailer];
      const sign = m.order.kind === "refund" ? 1 : -1;
      const tagIds = [...(t.tag_ids ?? []), syncTag];
      const notes = upsertNoteBlock(t.notes ?? "", m.order);
      const isTip = tipCharged && a.charged === m.order.tip;
      const plan = isTip
        ? ({ kind: "recategorize", categoryId: config.categoryMap.tipCategoryId } as const)
        : planSplits(goods, a.charged, config.categoryMap, t.category_id);
      if (plan.kind === "recategorize") {
        calls.push({
          tool: "UpdateTransaction",
          args: { transaction_id: t.id, category_id: plan.categoryId, tag_ids: tagIds, notes },
        });
        continue;
      }
      const splits = plan.lines.map((l) => ({ amount: (sign * l.amount) / 100, category_id: l.categoryId, tag_ids: [syncTag] }));
      calls.push({ tool: "UpdateTransactionSplits", args: { transaction_id: t.id, splits: JSON.stringify(splits) } });
      calls.push({ tool: "UpdateTransaction", args: { transaction_id: t.id, tag_ids: tagIds, notes } });
    }
  }
  return { needDetails: [], orders, synced, calls, needsReview };
}
