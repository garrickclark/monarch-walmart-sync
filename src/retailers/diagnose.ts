/**
 * Privacy-safe summary of a request the retailer's own page made, for working out how the site loads orders.
 * Keeps only the method, path shape, status and header NAMES: no values, cookies, query strings or IDs.
 */
export interface RequestSummary {
  host: string;
  method: string;
  path: string;
  status?: number;
  headerNames: string[];
}

export function describeRequest(details: {
  url: string;
  method: string;
  statusCode?: number;
  requestHeaders?: { name: string; value?: string | undefined }[];
}): RequestSummary {
  const u = new URL(details.url);
  const path = u.pathname
    .split("/")
    .map((seg) => (/^[0-9a-f]{32,}$/i.test(seg) ? "<hash>" : /^\d{6,}$/.test(seg) ? "<n>" : seg))
    .join("/");
  return {
    host: u.hostname,
    method: details.method,
    path,
    ...(details.statusCode !== undefined && { status: details.statusCode }),
    headerNames: [...new Set((details.requestHeaders ?? []).map((h) => h.name.toLowerCase()))].sort(),
  };
}
