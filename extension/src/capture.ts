/**
 * Injected into a walmart.com / samsclub.com tab (page context), so order requests come from the site itself.
 * Exposes one function the background script calls through scripting.executeScript. The page context can't
 * reach extension storage, so remembered orders come in as an argument and new ones go back in the result.
 */
import type { IsoDate, Order, Retailer } from "../../src/core/types";
import { listOrders } from "../../src/retailers/list-orders";
import { signInOptions } from "../../src/retailers/sign-in";
import type { SiteConfig } from "../../src/retailers/sites";

export interface CaptureResult {
  orders: Order[];
  problems: { retailer: Retailer; orderId: string; reason: string }[];
  remember: Record<string, Order>;
}

declare global {
  interface Window {
    __monarchWalmartProgress?: { done: number; total: number };
    __monarchWalmartCapture?: (
      retailer: Retailer,
      site: SiteConfig,
      since: IsoDate,
      today: IsoDate,
      remembered: Record<string, Order>,
    ) => Promise<CaptureResult>;
  }
}

window.__monarchWalmartCapture = async (retailer, site, since, today, remembered) => {
  delete window.__monarchWalmartProgress;
  const remember: Record<string, Order> = {};
  const result = await listOrders(retailer, site, since, (url, init) => window.fetch(url, init), {
    today,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    getCached: async (id) => remembered[id],
    setCached: async (id, order) => void (remember[id] = order),
    onProgress: (done, total) => void (window.__monarchWalmartProgress = { done, total }),
    // Sam's sign-in comes from its own page storage and goes only to samsclub.com; it never leaves the page.
    signIn: signInOptions(retailer, window.localStorage),
  });
  return { ...result, remember };
};
