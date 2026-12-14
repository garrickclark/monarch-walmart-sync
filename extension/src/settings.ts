import type { Retailer } from "../../src/core/types";
import type { Learned } from "../../src/retailers/learn";
import { SITES, type SiteConfig } from "../../src/retailers/sites";

export const RETAILERS: Retailer[] = ["walmart", "samsclub"];
export const ORIGINS = ["https://www.walmart.com/*", "https://www.samsclub.com/*"];

export interface LastExport {
  at: string;
  /** The sites this export covered (missing on exports made before per-site buttons: both). */
  retailers?: Retailer[];
  file?: string;
  counts: Partial<Record<Retailer, number>>;
  problems: number;
  errors: string[];
}

/**
 * Kept under separate storage keys so writers can't overwrite each other's data:
 * "settings" (popup), "learned" (webRequest listener), "lastExport" (export).
 */
export interface Settings {
  backfillDays: number;
  dailyExport: boolean;
  learned: Learnt;
  lastExport?: LastExport;
}
type Learnt = Partial<Record<Retailer, { headers: Record<string, string>; queries: Partial<SiteConfig["queries"]> }>>;

const DEFAULTS = { backfillDays: 90, dailyExport: false };

export async function loadSettings(): Promise<Settings> {
  const stored = await browser.storage.local.get(["settings", "learned", "lastExport"]);
  const prefs = stored.settings as Partial<typeof DEFAULTS> | undefined;
  return {
    backfillDays: prefs?.backfillDays ?? DEFAULTS.backfillDays,
    dailyExport: prefs?.dailyExport ?? DEFAULTS.dailyExport,
    learned: (stored.learned as Learnt | undefined) ?? {},
    ...(stored.lastExport ? { lastExport: stored.lastExport as LastExport } : {}),
  };
}

export async function savePrefs(patch: Partial<typeof DEFAULTS>): Promise<void> {
  const { backfillDays, dailyExport } = await loadSettings();
  await browser.storage.local.set({ settings: { backfillDays, dailyExport, ...patch } });
}

export async function saveLastExport(last: LastExport): Promise<void> {
  await browser.storage.local.set({ lastExport: last });
}

/** Built-in site settings with anything learned from the site's own requests laid on top. */
export function siteConfig(retailer: Retailer, settings: Settings): SiteConfig {
  const base = SITES[retailer];
  const learned = settings.learned[retailer];
  return {
    origin: base.origin,
    headers: { ...base.headers, ...learned?.headers },
    queries: { ...base.queries, ...learned?.queries },
  };
}

export async function remember(l: Learned): Promise<void> {
  const learned = ((await browser.storage.local.get("learned")).learned as Learnt | undefined) ?? {};
  const prev = learned[l.retailer] ?? { headers: {}, queries: {} };
  learned[l.retailer] = {
    headers: { ...prev.headers, ...l.headers },
    queries: { ...prev.queries, [l.query]: l.config },
  };
  await browser.storage.local.set({ learned });
}
