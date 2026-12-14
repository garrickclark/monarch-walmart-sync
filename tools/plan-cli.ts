/**
 * usage: node dist-cli/plan.mjs --export <export.json> [--export <another.json> ...] --transactions <transactions.json> --config <sync-config.json> [--synced <synced-orders.json>]
 * Prints a SyncPlan as JSON. Run by /walmart-sync; see .claude/skills/walmart-sync/SKILL.md.
 */
import { existsSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { buildSyncPlan, checkConfig, mergeExports } from "../src/plan";

const { values } = parseArgs({
  options: { export: { type: "string", multiple: true }, transactions: { type: "string" }, config: { type: "string" }, synced: { type: "string" } },
});
if (!values.export?.length || !values.transactions || !values.config) {
  console.error("usage: plan --export <file> --transactions <file> --config <file>");
  process.exit(2);
}
const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const txFile = read(values.transactions);
const transactions = Array.isArray(txFile) ? txFile : txFile.transactions;
// synced-orders.json: { "<retailer>:<order id>": ["<transaction id>", ...], ... }
const synced = values.synced && existsSync(values.synced) ? Object.keys(read(values.synced)) : [];
const config = read(values.config);
try {
  checkConfig(config);
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
console.log(JSON.stringify(buildSyncPlan(mergeExports(values.export.map(read)), transactions, config, synced), null, 1));
