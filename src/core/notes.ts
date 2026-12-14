import { formatCents } from "./money";
import type { Order, Retailer } from "./types";

const MARKERS: Record<Retailer, string> = {
  walmart: "— Walmart sync —",
  samsclub: "— Sam's sync —",
};

/** Adds (or replaces) this extension's block at the end of a transaction's notes, keeping the user's text. */
export function upsertNoteBlock(existing: string, order: Order): string {
  const marker = MARKERS[order.retailer];
  const kind = order.kind === "refund" ? "Refund · " : "";
  const header = `${marker} ${kind}Order #${order.id} · ${order.url}`;
  const items = order.lines.map((l) => `${l.quantity}× ${l.name}  ${formatCents(l.amount)}`);
  const totals = [`Tax ${formatCents(order.tax)}`];
  if (order.tip) totals.push(`Tip ${formatCents(order.tip)}`);
  if (order.fees) totals.push(`Fees ${formatCents(order.fees)}`);
  const block = [header, ...items, totals.join(" · ")].join("\n");

  const markerAt = existing.indexOf(marker);
  const userText = (markerAt === -1 ? existing : existing.slice(0, markerAt)).trimEnd();
  return userText ? `${userText}\n\n${block}` : block;
}
