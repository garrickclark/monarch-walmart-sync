import type { Cents, Order, OrderLine } from "./types";

export interface CategoryMap {
  /**
   * Retailer department or Walmart category path → Monarch category id.
   * Paths match by their longest mapped prefix, segment by segment ("0:976759" covers "0:976759:976782:…").
   */
  departments: Record<string, string>;
  /** Product id → Monarch category id, from the user's manual corrections. Wins over departments. */
  products: Record<string, string>;
  /** Case-insensitive "item name contains" rules, first match wins. Used when no category data matched. */
  keywordRules: { contains: string; categoryId: string }[];
  tipCategoryId: string;
}

export type SplitPlan =
  | { kind: "recategorize"; categoryId: string }
  | { kind: "split"; lines: { categoryId: string; amount: Cents }[] };

export type CategorySource = "product" | "department" | "keyword" | "fallback";

/** Category priority: chosen by hand for this product → retailer category path → keyword rule → fallback. */
export function resolveCategory(
  line: OrderLine,
  map: CategoryMap,
  fallbackCategoryId: string,
): { categoryId: string; source: CategorySource } {
  const product = map.products[line.productId];
  if (product) return { categoryId: product, source: "product" };
  const department = departmentCategory(map.departments, line.department);
  if (department) return { categoryId: department, source: "department" };
  const name = line.name.toLowerCase();
  const rule = map.keywordRules.find((r) => name.includes(r.contains.toLowerCase()));
  if (rule) return { categoryId: rule.categoryId, source: "keyword" };
  return { categoryId: fallbackCategoryId, source: "fallback" };
}

export function planSplits(order: Order, charged: Cents, map: CategoryMap, fallbackCategoryId: string): SplitPlan {
  const categoryOf = (l: OrderLine) => resolveCategory(l, map, fallbackCategoryId).categoryId;

  const byCategory = new Map<string, Cents>();
  for (const l of order.lines) byCategory.set(categoryOf(l), (byCategory.get(categoryOf(l)) ?? 0) + l.amount);
  const onlyCategory = byCategory.size === 1 ? [...byCategory.keys()][0]! : undefined;
  if (onlyCategory && (!order.tip || map.tipCategoryId === onlyCategory))
    return { kind: "recategorize", categoryId: onlyCategory };

  const itemTotal = order.lines.reduce((s, l) => s + l.amount, 0);
  const extras = order.tax + order.fees + order.discounts;
  // When only part of the order was charged to the card (gift card, EBT…), scale every line down.
  const scale = order.total ? charged / order.total : 1;
  const itemLines = [...byCategory].map(([categoryId, amount]) => ({
    categoryId,
    amount: Math.round((amount + (extras * amount) / itemTotal) * scale),
  }));
  const tipLines = order.tip ? [{ categoryId: map.tipCategoryId, amount: Math.round(order.tip * scale) }] : [];

  // Rounding leftovers go to the largest item line (never the tip, which is exact).
  const leftover = charged - [...itemLines, ...tipLines].reduce((s, l) => s + l.amount, 0);
  const largest = itemLines.reduce((a, b) => (b.amount > a.amount ? b : a));
  largest.amount += leftover;
  // A tip in a category that already has an item line joins that line rather than repeating the category.
  const sameAsTip = tipLines[0] && itemLines.find((l) => l.categoryId === tipLines[0]!.categoryId);
  if (sameAsTip) sameAsTip.amount += tipLines[0]!.amount;
  // $0 lines (from scaling a tiny charge) are dropped; if one line is left, that is a recategorize.
  const lines = [...itemLines, ...(sameAsTip ? [] : tipLines)].filter((l) => l.amount !== 0);
  if (lines.length === 1) return { kind: "recategorize", categoryId: lines[0]!.categoryId };
  return { kind: "split", lines };
}

function departmentCategory(departments: Record<string, string>, department: string): string | undefined {
  const segments = department.split(":");
  for (let n = segments.length; n > 0; n--) {
    const hit = departments[segments.slice(0, n).join(":")];
    if (hit) return hit;
  }
  return undefined;
}
