import type { Retailer } from "../../src/core/types";
import { loadSettings, ORIGINS, RETAILERS, savePrefs, type LastExport } from "./settings";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = $<HTMLDivElement>("status");
const days = $<HTMLInputElement>("days");
const daily = $<HTMLInputElement>("daily");
const exportButtons = [...document.querySelectorAll<HTMLButtonElement>("button[data-export]")];
const LABEL: Record<Retailer, string> = { walmart: "Walmart", samsclub: "Sam's Club" };

function show(last: LastExport | undefined) {
  if (!last) return void (status.textContent = "No export yet.");
  const counts = (last.retailers ?? RETAILERS).map((r) => `${LABEL[r]}: ${last.counts[r] ?? "–"} orders`).join(" · ");
  const lines = [`Last export ${new Date(last.at).toLocaleString()}`, counts];
  if (last.problems) lines.push(`${last.problems} order(s) couldn't be read; they'll show in /walmart-sync for review.`);
  if (last.file) lines.push(`Saved to Downloads/${last.file}`);
  status.textContent = lines.join("\n");
  for (const err of last.errors) {
    const p = document.createElement("div");
    p.className = "error";
    p.textContent = err;
    status.append(p);
  }
}

interface ExportState {
  running: boolean;
  step: string;
  startedAt: string;
}

async function render() {
  const stored = await browser.storage.local.get("exportState");
  const state = stored.exportState as ExportState | undefined;
  if (state?.running) {
    for (const b of exportButtons) b.disabled = true;
    const minutes = Math.floor((Date.now() - Date.parse(state.startedAt)) / 60_000);
    status.textContent = `Exporting… ${state.step}\n(started ${minutes} min ago; you can close this popup, the export keeps going)`;
    return;
  }
  for (const b of exportButtons) b.disabled = false;
  show((await loadSettings()).lastExport);
}

async function init() {
  const settings = await loadSettings();
  days.value = String(settings.backfillDays);
  daily.checked = settings.dailyExport;
  await render();
  browser.storage.onChanged.addListener((changes) => {
    if (changes.exportState || changes.lastExport) void render();
  });
}

days.addEventListener("change", () => void savePrefs({ backfillDays: Math.max(1, Number(days.value) || 90) }));
daily.addEventListener("change", async () => {
  await savePrefs({ dailyExport: daily.checked });
  await browser.runtime.sendMessage({ type: "schedule" });
});
for (const button of exportButtons) {
  button.addEventListener("click", async () => {
    // "all", or one retailer: data-export="walmart" / "samsclub".
    const which = button.dataset.export;
    const retailers = RETAILERS.filter((r) => which === "all" || which === r);
    // Firefox MV3 treats host access as optional: ask for it on this click if it isn't granted yet.
    if (!(await browser.permissions.request({ origins: ORIGINS }))) {
      status.textContent = "The extension needs access to walmart.com and samsclub.com to read your orders.";
      return;
    }
    for (const b of exportButtons) b.disabled = true;
    status.textContent = `Starting export (${retailers.map((r) => LABEL[r]).join(" and ")})…`;
    await browser.runtime.sendMessage({ type: "export", retailers });
  });
}

void init();

$<HTMLButtonElement>("diag").addEventListener("click", async () => {
  const stored = await browser.storage.local.get(["diagnostics", "learned", "lastExport"]);
  const learned = (stored.learned ?? {}) as Record<string, { headers: Record<string, string>; queries: Record<string, { path: string }> }>;
  const report = {
    version: browser.runtime.getManifest().version,
    lastExportErrors: (stored.lastExport as LastExport | undefined)?.errors ?? [],
    // Which queries were learned, and the header names only.
    learned: Object.fromEntries(
      Object.entries(learned).map(([site, l]) => [
        site,
        { headerNames: Object.keys(l.headers).sort(), queries: Object.keys(l.queries) },
      ]),
    ),
    requests: stored.diagnostics ?? [],
  };
  await navigator.clipboard.writeText(JSON.stringify(report, null, 1));
  status.textContent = "Diagnostics copied. Paste them into the chat with Claude.";
});
