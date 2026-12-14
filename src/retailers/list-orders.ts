/**
 * Fetches every order since a date from walmart.com or samsclub.com, using the browser's logged-in session.
 * Runs in the extension; `fetchFn` is the browser's fetch (injected for tests).
 *
 * Gentle on the site: pauses between requests, backs off on HTTP 429, and reuses remembered orders
 * older than two weeks (they no longer change), so routine exports only fetch new orders.
 */
import type { IsoDate, Order, Retailer } from "../core/types";
import type { OrderExport } from "../plan";
import { parseOrder, parsePurchaseHistory } from "./orchestra";
import type { QueryName, SiteConfig } from "./sites";

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export interface ListOptions {
  today: IsoDate;
  sleep: (ms: number) => Promise<void>;
  getCached: (orderId: string) => Promise<Order | undefined>;
  setCached: (orderId: string, order: Order) => Promise<void>;
  /** Called once the order list is known (0 of total) and after each order, whatever its outcome. */
  onProgress?: (done: number, total: number) => void;
  /** Sign-in header values to try in turn (see sign-in.ts); the first the site accepts is kept. */
  signIn?: string[];
}

const LABEL: Record<Retailer, string> = { walmart: "Walmart", samsclub: "Sam's Club" };
const OPERATION: Record<QueryName, string> = { purchaseHistory: "PurchaseHistoryV3", getOrder: "getOrder" };
const MAX_PAGES = 50;
const PAUSE_MS = 1500;
const PAUSE_JITTER_MS = 1000;
const BACKOFF_MS = [60_000, 120_000, 300_000];
const SETTLED_AFTER_DAYS = 14;

const daysBefore = (date: IsoDate, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);

export async function listOrders(
  retailer: Retailer,
  site: SiteConfig,
  since: IsoDate,
  fetchFn: FetchFn,
  opts: ListOptions,
): Promise<{ orders: Order[]; problems: OrderExport["problems"] }> {
  const signIn = [...(opts.signIn ?? [])];
  const call = async (query: QueryName, variables: Record<string, unknown>): Promise<Response> => {
    const url = `${site.origin}${site.queries[query].path}?variables=${encodeURIComponent(JSON.stringify(variables))}`;
    const init: RequestInit = {
      credentials: "include",
      headers: {
        ...site.headers,
        accept: "application/json",
        "content-type": "application/json",
        "x-apollo-operation-name": OPERATION[query],
        ...(signIn[0] ? { authorization: signIn[0] } : {}),
      },
    };
    for (let attempt = 0; ; attempt++) {
      await opts.sleep(PAUSE_MS + Math.random() * PAUSE_JITTER_MS);
      const res = await fetchFn(url, init);
      if (res.status !== 429) return res;
      const backoff = BACKOFF_MS[attempt];
      if (backoff === undefined)
        throw new Error(`${LABEL[retailer]} is limiting requests (HTTP 429)`);
      const retryAfter = Number(res.headers.get("retry-after")) * 1000 || 0;
      await opts.sleep(Math.max(backoff, retryAfter));
    }
  };

  const refs = [];
  let cursor: string | null = "";
  for (let page = 0; cursor !== null && page < MAX_PAGES; page++) {
    const base = site.queries.purchaseHistory.variables as { input?: Record<string, unknown> };
    const res = await call("purchaseHistory", { ...base, input: { ...base.input, cursor } });
    if (!res.ok) throw new Error(`${LABEL[retailer]} order history request failed (HTTP ${res.status})`);
    const body = await res.json();
    const refused = (body?.errors ?? []).some((e: { message?: string }) => e.message === "UNAUTHENTICATED");
    if (refused && signIn.length > 1) {
      signIn.shift(); // try the next sign-in form on the same page
      page--;
      continue;
    }
    const parsed = parsePurchaseHistory(body, since);
    refs.push(...parsed.orders);
    cursor = parsed.nextCursor;
  }

  const settledBefore = daysBefore(opts.today, SETTLED_AFTER_DAYS);
  const orders: Order[] = [];
  const problems: OrderExport["problems"] = [];
  let done = 0;
  const progressed = () => opts.onProgress?.(++done, refs.length);
  opts.onProgress?.(0, refs.length);
  for (const ref of refs) {
    const cached = await opts.getCached(ref.id);
    if (cached) {
      orders.push(cached);
      progressed();
      continue;
    }
    const res = await call("getOrder", { ...site.queries.getOrder.variables, orderId: ref.id, orderIsInStore: ref.isInStore });
    if (!res.ok) {
      problems.push({ retailer, orderId: ref.id, reason: `order details request failed (HTTP ${res.status})` });
      progressed();
      continue;
    }
    try {
      const order = parseOrder(retailer, await res.json());
      orders.push(order);
      if (order.orderDate < settledBefore) await opts.setCached(ref.id, order);
    } catch (e) {
      problems.push({ retailer, orderId: ref.id, reason: e instanceof Error ? e.message : String(e) });
    }
    progressed();
  }
  return { orders, problems };
}
