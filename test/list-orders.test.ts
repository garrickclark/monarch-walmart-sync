import { readFileSync } from "node:fs";
import { listOrders } from "../src/retailers/list-orders";
import { SITES } from "../src/retailers/sites";

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/orchestra/${name}.json`, import.meta.url), "utf8"));

interface Sent {
  url: URL;
  variables: Record<string, any>;
  headers: Record<string, string>;
}

/** A fake walmart.com: order history pages by cursor, order details by id. */
function fakeSite(pages: Record<string, object>, orders: Record<string, object | number | (object | number)[]>) {
  const sent: Sent[] = [];
  const fetchFn = async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    const variables = JSON.parse(url.searchParams.get("variables") ?? "{}");
    sent.push({ url, variables, headers: init?.headers as Record<string, string> });
    let body: object | number | undefined = url.pathname.includes("PurchaseHistoryV3") ? pages[variables.input.cursor] : undefined;
    if (!url.pathname.includes("PurchaseHistoryV3")) {
      const queued = orders[variables.orderId];
      body = Array.isArray(queued) ? queued.shift() : queued; // an array = successive responses
    }
    if (body === undefined || typeof body === "number") return new Response(null, { status: body ?? 404 });
    return new Response(JSON.stringify(body), { status: 200 });
  };
  return { sent, fetchFn };
}

/** Options with an instant, recording sleep and an in-memory cache. */
function quiet(cached: Record<string, object> = {}) {
  const sleeps: number[] = [];
  const cache = new Map(Object.entries(cached)) as Map<string, any>;
  return {
    sleeps,
    cache,
    today: "2026-07-14",
    sleep: async (ms: number) => void sleeps.push(ms),
    getCached: async (id: string) => cache.get(id),
    setCached: async (id: string, order: any) => void cache.set(id, order),
  };
}

const lastPage = { data: { purchaseHistory: { orders: [], pageInfo: { nextPageCursor: null } } } };

describe("listOrders", () => {
  it("pages through history and reads every order in the window", async () => {
    const { sent, fetchFn } = fakeSite(
      { "": fixture("walmart-history"), "cursor-2": lastPage },
      {
        "200000000000900": fixture("walmart-delivery-tip-fees"),
        "200000000000901": fixture("walmart-three-shipments"),
        "200000000000902": fixture("walmart-in-store"),
      },
    );
    const result = await listOrders("walmart", SITES.walmart, "2026-07-08", fetchFn, quiet());

    expect(result.orders.map((o) => o.total)).toEqual([5623, 6438, 10000]);
    expect(result.problems).toEqual([]);
    const history = sent.filter((s) => s.url.pathname.includes("PurchaseHistoryV3"));
    expect(history.map((s) => s.variables.input.cursor)).toEqual(["", "cursor-2"]);
    const detail = sent.find((s) => s.variables.orderId === "200000000000900")!;
    expect(detail.url.origin + detail.url.pathname).toBe(SITES.walmart.origin + SITES.walmart.queries.getOrder.path);
    expect(detail.headers).toMatchObject({ "x-o-bu": "WALMART-US", "x-apollo-operation-name": "getOrder" });
  });

  it("reports an order it can't read instead of failing the whole export", async () => {
    const broken = fixture("walmart-delivery-tip-fees");
    broken.data.order.priceDetails.grandTotal.value = 1;
    const { fetchFn } = fakeSite(
      { "": fixture("walmart-history"), "cursor-2": lastPage },
      { "200000000000900": broken, "200000000000901": 500, "200000000000902": fixture("walmart-in-store") },
    );
    const result = await listOrders("walmart", SITES.walmart, "2026-07-08", fetchFn, quiet());
    expect(result.orders).toHaveLength(1);
    expect(result.problems).toEqual([
      { retailer: "walmart", orderId: "200000000000900", reason: expect.stringContaining("doesn't add up") },
      { retailer: "walmart", orderId: "200000000000901", reason: "order details request failed (HTTP 500)" },
    ]);
  });

  it("fails clearly when the order history query is rejected", async () => {
    const { fetchFn } = fakeSite({}, {});
    await expect(listOrders("samsclub", SITES.samsclub, "2026-07-04", fetchFn, quiet())).rejects.toThrow(
      /Sam's Club order history request failed \(HTTP 404\)/,
    );
  });
});

describe("listOrders pacing and caching", () => {
  const history = () => ({ "": fixture("walmart-history"), "cursor-2": lastPage });

  it("pauses between order requests", async () => {
    const opts = quiet();
    const { fetchFn } = fakeSite(history(), {
      "200000000000900": fixture("walmart-delivery-tip-fees"),
      "200000000000901": fixture("walmart-three-shipments"),
      "200000000000902": fixture("walmart-in-store"),
    });
    await listOrders("walmart", SITES.walmart, "2026-07-08", fetchFn, opts);
    expect(opts.sleeps.length).toBeGreaterThanOrEqual(3);
    expect(Math.min(...opts.sleeps)).toBeGreaterThanOrEqual(1000);
  });

  it("uses remembered orders instead of asking the site again", async () => {
    const remembered = { retailer: "walmart", id: "remembered", total: 1 };
    const opts = quiet({ "200000000000900": remembered });
    const { sent, fetchFn } = fakeSite(history(), {
      "200000000000901": fixture("walmart-three-shipments"),
      "200000000000902": fixture("walmart-in-store"),
    });
    const result = await listOrders("walmart", SITES.walmart, "2026-07-08", fetchFn, opts);
    expect(sent.some((s) => s.variables.orderId === "200000000000900")).toBe(false);
    expect(result.orders[0]).toBe(remembered);
  });

  it("remembers orders more than two weeks old, not recent ones that may still change", async () => {
    const opts = quiet();
    const { fetchFn } = fakeSite(
      { "": fixture("walmart-history"), "cursor-2": lastPage },
      {
        "200000000000900": fixture("walmart-delivery-tip-fees"), // 2026-07-07
        "200000000000901": fixture("walmart-three-shipments"), // 2026-07-07
        "200000000000902": fixture("walmart-in-store"), // 2025-11-05
      },
    );
    await listOrders("walmart", SITES.walmart, "2026-07-08", fetchFn, { ...opts, today: "2026-07-18" });
    expect([...opts.cache.keys()]).toEqual(["200000000000902"]);
  });

  it("backs off and retries when the site says to slow down", async () => {
    const opts = quiet();
    const { fetchFn } = fakeSite(history(), {
      "200000000000900": [429, fixture("walmart-delivery-tip-fees")],
      "200000000000901": fixture("walmart-three-shipments"),
      "200000000000902": fixture("walmart-in-store"),
    });
    const result = await listOrders("walmart", SITES.walmart, "2026-07-08", fetchFn, opts);
    expect(result.orders).toHaveLength(3);
    expect(Math.max(...opts.sleeps)).toBeGreaterThanOrEqual(60_000);
  });

  it("stops the whole export when the site keeps saying to slow down", async () => {
    const { fetchFn } = fakeSite(history(), { "200000000000900": [429, 429, 429, 429] });
    await expect(listOrders("walmart", SITES.walmart, "2026-07-08", fetchFn, quiet())).rejects.toThrow(
      /Walmart is limiting requests \(HTTP 429\)/,
    );
  });
});

describe("listOrders progress", () => {
  it("reports how many orders are done out of the total", async () => {
    const progress: [number, number][] = [];
    const { fetchFn } = fakeSite(
      { "": fixture("walmart-history"), "cursor-2": lastPage },
      {
        "200000000000900": fixture("walmart-delivery-tip-fees"),
        "200000000000901": 500,
        "200000000000902": fixture("walmart-in-store"),
      },
    );
    await listOrders("walmart", SITES.walmart, "2026-07-08", fetchFn, {
      ...quiet({ "200000000000902": { id: "cached" } }),
      onProgress: (done, total) => void progress.push([done, total]),
    });
    expect(progress).toEqual([[0, 3], [1, 3], [2, 3], [3, 3]]);
  });
});

describe("listOrders sign-in", () => {
  const unauthenticated = { errors: [{ message: "UNAUTHENTICATED" }], data: { purchaseHistory: null } };

  /** A fake Sam's that only answers requests carrying the right sign-in header. */
  function guarded(good: string) {
    const site = fakeSite(
      { "": fixture("sams-history"), [cursorAfter("sams-history")]: lastPage },
      new Proxy({}, { get: () => fixture("sams-in-club") }),
    );
    const fetchFn = async (url: string, init?: RequestInit) => {
      const auth = (init?.headers as Record<string, string>).authorization;
      if (auth !== good) {
        site.sent.push({ url: new URL(url), variables: {}, headers: init?.headers as Record<string, string> });
        return new Response(JSON.stringify(unauthenticated), { status: 200 });
      }
      return site.fetchFn(url, init);
    };
    return { sent: site.sent, fetchFn };
  }

  it("tries each sign-in form until the site accepts one, then keeps using it", async () => {
    const { sent, fetchFn } = guarded("Bearer tok");
    const result = await listOrders("samsclub", SITES.samsclub, "1999-08-04", fetchFn, { ...quiet(), signIn: ["tok", "Bearer tok"] });
    expect(result.orders.length).toBeGreaterThan(0);
    expect(sent.slice(1).every((s) => s.headers.authorization === "Bearer tok")).toBe(true);
  });

  it("reports the site's refusal when no sign-in form works", async () => {
    const { fetchFn } = guarded("other");
    await expect(
      listOrders("samsclub", SITES.samsclub, "1999-08-04", fetchFn, { ...quiet(), signIn: ["tok", "Bearer tok"] }),
    ).rejects.toThrow(/UNAUTHENTICATED/);
  });
});

function cursorAfter(name: string): string {
  return fixture(name).data.purchaseHistory.pageInfo.nextPageCursor ?? "none";
}
