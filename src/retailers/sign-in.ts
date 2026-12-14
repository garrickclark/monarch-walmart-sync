/**
 * Sam's order data needs the sign-in token its own page keeps in the page's storage ("authToken").
 * The capture code reads it inside the Sam's page and sends it only back to samsclub.com; it is never
 * stored by the extension, logged, exported or returned from the page.
 */
import type { Retailer } from "../core/types";

const STORAGE_KEY: Record<Retailer, string | null> = { walmart: null, samsclub: "authToken" };
const LABEL: Record<Retailer, string> = { walmart: "Walmart", samsclub: "Sam's Club" };

/** Header values to try, in order; empty when the site needs none. */
export function signInOptions(retailer: Retailer, storage: { getItem(key: string): string | null }): string[] {
  const key = STORAGE_KEY[retailer];
  if (!key) return [];
  const token = storage.getItem(key);
  if (!token) throw new Error(`${LABEL[retailer]} sign-in wasn't found on the page`);
  return /^bearer /i.test(token) ? [token] : [token, `Bearer ${token}`];
}
