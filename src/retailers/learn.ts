/**
 * Learns current query IDs, variables and site headers from a request the retailer's own page made.
 * Called from a webRequest listener; cookies and other secrets are never kept.
 */
import type { Retailer } from "../core/types";
import type { QueryConfig, QueryName } from "./sites";

const HOSTS: Record<string, Retailer> = { "www.walmart.com": "walmart", "www.samsclub.com": "samsclub" };
const OPERATIONS: Record<string, QueryName> = { PurchaseHistoryV3: "purchaseHistory", getOrder: "getOrder" };
const KEEP_HEADERS = new Set(["x-o-bu", "tenant-id", "x-o-mart", "x-o-platform", "x-o-platform-version", "x-o-segment", "wm_mp"]);

export interface Learned {
  retailer: Retailer;
  query: QueryName;
  config: QueryConfig;
  headers: Record<string, string>;
}

export function learnFromRequest(url: string, headers: { name: string; value?: string | undefined }[]): Learned | null {
  const u = new URL(url);
  const retailer = HOSTS[u.hostname];
  const match = /^\/orchestra\/[a-z]+\/graphql\/([A-Za-z0-9]+)\/[0-9a-f]+$/.exec(u.pathname);
  const query = match && OPERATIONS[match[1]!];
  const rawVariables = u.searchParams.get("variables");
  if (!retailer || !query || !rawVariables) return null;

  let variables: Record<string, unknown>;
  try {
    variables = JSON.parse(rawVariables);
  } catch {
    return null;
  }
  const kept: Record<string, string> = {};
  for (const h of headers) {
    const name = h.name.toLowerCase();
    if (KEEP_HEADERS.has(name) && h.value !== undefined) kept[name] = h.value;
  }
  return { retailer, query, config: { path: u.pathname, variables }, headers: kept };
}

