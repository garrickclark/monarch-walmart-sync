import type { Order, Retailer } from "../../src/core/types";
import type { CaptureResult } from "./capture";
import { EXPORT_VERSION, type OrderExport } from "../../src/plan";
import { describeRequest, type RequestSummary } from "../../src/retailers/diagnose";
import { learnFromRequest } from "../../src/retailers/learn";
import { SignedOutError, withSignInRetry } from "../../src/retailers/sign-in-retry";
import { downloadQuietly } from "./quiet-download";
import { loadSettings, remember, RETAILERS, saveLastExport, siteConfig, type LastExport } from "./settings";

const ALARM = "daily-export";
const LABEL = { walmart: "Walmart", samsclub: "Sam's Club" } as const;
const COOLDOWN_MS = 12 * 60 * 60_000;
/** Time after a page load for the site to renew its sign-in. */
const SETTLE_MS = 3000;
/** True while our own capture runs: its requests must not be learned from (they carry our own variables). */
let capturing = false;

// Learn current query IDs, variables and headers whenever the site's own pages make their requests.
browser.webRequest.onBeforeSendHeaders.addListener(
  (details) => {
    if (capturing) return undefined;
    const learned = learnFromRequest(details.url, details.requestHeaders ?? []);
    if (learned) void remember(learned);
    return undefined;
  },
  { urls: ["https://www.walmart.com/orchestra/*", "https://www.samsclub.com/orchestra/*"] },
  ["requestHeaders"],
);

// Diagnostics: a privacy-safe log of the requests the sites' own pages make (names only, see diagnose.ts).
const DIAG_URLS = ["https://www.walmart.com/*", "https://www.samsclub.com/*"];
const DIAG_LIMIT = 80;
const pendingHeaders = new Map<string, { name: string }[]>();
browser.webRequest.onSendHeaders.addListener(
  (d) => {
    if (!capturing) pendingHeaders.set(d.requestId, (d.requestHeaders ?? []).map((h) => ({ name: h.name })));
  },
  { urls: DIAG_URLS, types: ["xmlhttprequest", "main_frame"] },
  ["requestHeaders"],
);
browser.webRequest.onCompleted.addListener(
  (d) => {
    const headers = pendingHeaders.get(d.requestId);
    pendingHeaders.delete(d.requestId);
    if (!headers) return;
    void logRequest(describeRequest({ url: d.url, method: d.method, statusCode: d.statusCode, requestHeaders: headers }));
  },
  { urls: DIAG_URLS, types: ["xmlhttprequest", "main_frame"] },
);

async function logRequest(entry: RequestSummary): Promise<void> {
  const log = ((await browser.storage.local.get("diagnostics")).diagnostics as RequestSummary[] | undefined) ?? [];
  log.push(entry);
  await browser.storage.local.set({ diagnostics: log.slice(-DIAG_LIMIT) });
}

browser.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM) void exportOrders();
});

browser.runtime.onMessage.addListener((message: { type: string; retailers?: Retailer[] }) => {
  if (message.type === "export") {
    const retailers = RETAILERS.filter((r) => !message.retailers || message.retailers.includes(r));
    void exportOrders(retailers); // runs on after the popup closes; progress goes to storage ("exportState")
    return Promise.resolve();
  }
  if (message.type === "schedule") return schedule();
  return undefined;
});

async function schedule(): Promise<void> {
  const { dailyExport } = await loadSettings();
  await browser.alarms.clear(ALARM);
  if (dailyExport) browser.alarms.create(ALARM, { periodInMinutes: 24 * 60, delayInMinutes: 1 });
}

/** Live export status for the popup. */
export interface ExportState {
  running: boolean;
  step: string;
  startedAt: string;
}
const setState = (state: ExportState) => browser.storage.local.set({ exportState: state });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type OrderMemory = Partial<Record<Retailer, Record<string, Order>>>;

async function captureIn(retailer: Retailer, since: string, step: (text: string) => Promise<void>): Promise<CaptureResult> {
  const settings = await loadSettings();
  const site = siteConfig(retailer, settings);
  const memory = ((await browser.storage.local.get("orderMemory")).orderMemory as OrderMemory | undefined) ?? {};
  const today = new Date().toISOString().slice(0, 10);

  // Always a fresh tab of our own: a tab left open for a while holds an expired sign-in, and a newly loaded
  // page renews it. Closed again afterwards.
  await step(`${LABEL[retailer]}: opening the site`);
  const tab = await browser.tabs.create({ url: `${site.origin}/orders`, active: false });
  const tabId = tab.id!;
  const run = async (): Promise<CaptureResult> => {
    await step(`${LABEL[retailer]}: reading your order list`);
    await browser.scripting.executeScript({ target: { tabId }, world: "MAIN", files: ["capture.js"] });
    // Poll the page for progress while the capture runs there.
    const polling = setInterval(async () => {
      try {
        const [r] = await browser.scripting.executeScript({
          target: { tabId },
          world: "MAIN",
          func: () => (window as any).__monarchWalmartProgress ?? null,
        });
        const p = r?.result as { done: number; total: number } | null;
        if (p) await step(`${LABEL[retailer]}: reading order ${p.done} of ${p.total}`);
      } catch {
        /* the tab may be busy; try again next tick */
      }
    }, 3000);
    try {
      const [result] = await browser.scripting.executeScript({
        target: { tabId },
        world: "MAIN",
        func: (r: string, s: unknown, d: string, t: string, m: unknown) => (window as any).__monarchWalmartCapture(r, s, d, t, m),
        args: [retailer, site, since, today, memory[retailer] ?? {}],
      });
      if (result?.error) throw result.error;
      return result!.result as CaptureResult;
    } finally {
      clearInterval(polling);
    }
  };
  const refresh = async () => {
    await step(`${LABEL[retailer]}: refreshing the sign-in`);
    await browser.tabs.reload(tabId);
    await sleep(1000);
    await waitForLoad(tabId);
    await sleep(SETTLE_MS); // the page renews its sign-in just after loading
  };
  try {
    await waitForLoad(tabId);
    await sleep(SETTLE_MS);
    const captured = await withSignInRetry(run, refresh);
    memory[retailer] = { ...memory[retailer], ...captured.remember };
    await browser.storage.local.set({ orderMemory: memory });
    return captured;
  } finally {
    await browser.tabs.remove(tabId).catch(() => undefined);
  }
}

/** Resolves once the tab has loaded, or after 30 s at most (never hangs). */
async function waitForLoad(tabId: number): Promise<void> {
  for (let waited = 0; waited < 30_000; waited += 500) {
    const tab = await browser.tabs.get(tabId);
    if (tab.status === "complete") return;
    await sleep(500);
  }
}

// Signing in is always the person's own step: the extension only points them to the site.
async function notifySignedOut(retailer: Retailer): Promise<void> {
  await browser.notifications.create(`signed-out:${retailer}`, {
    type: "basic",
    title: `Sign in to ${LABEL[retailer]}`,
    message: `The order export couldn't read your ${LABEL[retailer]} orders because you're signed out. Click to open the site.`,
  });
}

browser.notifications.onClicked.addListener(async (id) => {
  const retailer = RETAILERS.find((r) => id === `signed-out:${r}`);
  if (!retailer) return;
  const { origin } = siteConfig(retailer, await loadSettings());
  await browser.tabs.create({ url: `${origin}/orders`, active: true });
  await browser.notifications.clear(id);
});

let running: Promise<LastExport> | undefined;

function exportOrders(retailers: Retailer[] = RETAILERS): Promise<LastExport> {
  running ??= runExport(retailers).finally(() => (running = undefined));
  return running;
}

async function runExport(retailers: Retailer[]): Promise<LastExport> {
  const settings = await loadSettings();
  const startedAt = new Date().toISOString();
  const step = (text: string) => setState({ running: true, step: text, startedAt });
  const since = new Date(Date.now() - settings.backfillDays * 86_400_000).toISOString().slice(0, 10);
  const exp: OrderExport = { version: EXPORT_VERSION, exportedAt: startedAt, since, orders: [], problems: [] };
  const last: LastExport = { at: startedAt, retailers, counts: {}, problems: 0, errors: [] };

  // After a site says to slow down (HTTP 429), leave it alone for a while: retrying sooner keeps the limit going.
  const cooldown = ((await browser.storage.local.get("cooldown")).cooldown as Partial<Record<Retailer, string>> | undefined) ?? {};
  capturing = true;
  try {
    for (const retailer of retailers) {
      const until = cooldown[retailer];
      if (until && Date.parse(until) > Date.now()) {
        const at = new Date(until).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });
        last.errors.push(`${LABEL[retailer]}: skipped — it asked us to slow down. The next export will try it after ${at}.`);
        continue;
      }
      try {
        const { orders, problems } = await captureIn(retailer, since, step);
        exp.orders.push(...orders);
        exp.problems.push(...problems);
        last.counts[retailer] = orders.length;
      } catch (e) {
        if (e instanceof SignedOutError) {
          const origin = siteConfig(retailer, settings).origin;
          last.errors.push(`${LABEL[retailer]}: you're signed out. Sign in at ${origin}, then export again (or let the daily export pick it up).`);
          await notifySignedOut(retailer);
          continue;
        }
        const message = e instanceof Error ? e.message : String(e);
        if (message.includes("HTTP 429")) {
          cooldown[retailer] = new Date(Date.now() + COOLDOWN_MS).toISOString();
          await browser.storage.local.set({ cooldown });
        }
        last.errors.push(
          message.includes("HTTP 429")
            ? `${LABEL[retailer]}: ${message}. The extension will leave it alone for 12 hours; the next export after that tries again.`
            : `${LABEL[retailer]}: ${message}. Make sure you're signed in, then visit ${siteConfig(retailer, settings).origin}/orders once so the extension can refresh its settings.`,
        );
      }
    }
  } finally {
    capturing = false;
  }
  last.problems = exp.problems.length;

  if (exp.orders.length || exp.problems.length) {
    await step("Saving the file");
    // A one-site export gets its own file so it never overwrites a full export from the same day;
    // /walmart-sync merges the recent files.
    const only = retailers.length === 1 ? `-${retailers[0]}` : "";
    const file = `monarch-walmart-sync/walmart-sync-${startedAt.slice(0, 10)}${only}.json`;
    const url = URL.createObjectURL(new Blob([JSON.stringify(exp, null, 1)], { type: "application/json" }));
    try {
      // Saved, then removed from Firefox's downloads list so the daily export stays out of the way.
      await downloadQuietly(browser.downloads, { url, filename: file });
      last.file = file;
    } catch (e) {
      last.errors.push(`Saving the file: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }
  }
  await saveLastExport(last);
  await setState({ running: false, step: "", startedAt });
  return last;
}

// A previous export can't still be running after the background page restarts.
void setState({ running: false, step: "", startedAt: "" });
void schedule();
