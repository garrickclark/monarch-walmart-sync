---
name: walmart-sync
description: Apply the newest Walmart / Sam's Club order export to Monarch through the Monarch connector — itemized notes, category splits and sync tags, with a preview first. Use when the user runs /walmart-sync or asks to sync Walmart or Sam's Club orders into Monarch.
---

# /walmart-sync

Turns the browser extension's order export into Monarch changes. The planner (`dist-cli/plan.mjs`) decides
everything; you fetch data, run it, show the preview, and make the calls it lists. Never write a change the
planner did not produce, and never write before the user approves the preview.

Project root: the repository this skill belongs to, i.e. the folder that contains `.claude/skills/walmart-sync/`.
If the skill was reached through a link (e.g. from `~/.claude/skills/`), resolve the link's real path first
(`realpath`, or `(Get-Item <dir>).Target` in PowerShell); confirm by finding `tools/plan-cli.ts` there. Run every
command below from the project root. Work files go in the session scratchpad.
Use `intent: "organizing_finances"` on every Monarch call.

## 1. Inputs

1. If `node_modules/` is missing, run `npm install`. If `dist-cli/plan.mjs` is missing or older than `src/`, run
   `npm run build`.
2. Exports: every `walmart-sync-*.json` in the `monarch-walmart-sync` folder inside the user's Downloads folder
   (`%USERPROFILE%\Downloads` on Windows, `~/Downloads` on macOS and Linux; ask if it isn't there) from the last 7 days
   (by file date). Full exports are `walmart-sync-<date>.json`; the popup's per-site buttons write
   `walmart-sync-<date>-walmart.json` / `-samsclub.json`. Pass them all to the planner (it keeps the newest copy of each
   order). Report each file's `exportedAt`, `since`, order count per retailer and `problems` count. If the newest is more
   than 2 days old, say so and ask whether to continue or export again first (extension popup → **Export orders now**,
   or one site's button).
3. Config: `config/sync-config.json`. If it is missing, or the planner says placeholders are left, do
   **First-time setup** below before anything else.
4. Synced orders: `config/synced-orders.json` (`{ "<retailer>:<order id>": [transaction ids] }`; may not exist yet).

### First-time setup

1. GetCategories and GetTags.
2. Start from `config/sync-config.example.json`. For each placeholder (`<Groceries id>`, `<Household id>`,
   `<Pets id>`, `<Personal Care id>`, `<Home id>`, `<Shopping id>`), propose the user's closest Monarch category by
   name, show the whole list, and let the user change any of them. `tipCategoryId` is where delivery tips go.
3. Tags: look for tags named `Walmart Sync` and `Sam's Sync` (or ones the user picks). If they don't exist, ask
   before creating them with CreateTag; creating tags is a write.
4. Write `config/sync-config.json` (it is gitignored: it holds the user's own IDs) and continue with step 4 above.

## 2. Candidate transactions

From the earliest `since` minus 2 days to today, call GetTransactions once per merchant with
`filters: {"transaction_type":"All","search":"Walmart"}` and `{"transaction_type":"All","search":"Sam's Club"}`,
`limit: 100`, following `next_offset` until done. Write every returned transaction to `transactions.json` in the
scratchpad as `{"transactions":[...]}`, copying the connector's fields unchanged
(`id, date, pending, merchant, amount, category_id, account_id, is_split`, and `original_transaction_id` when present: split pieces, which the planner skips).

## 3. Plan (two passes)

```
node dist-cli/plan.mjs --export <file1> [--export <file2> ...] --transactions <scratchpad>/transactions.json --config config/sync-config.json --synced config/synced-orders.json
```

If `needDetails` is not empty: fetch those IDs with GetTransactions `filters: {"transaction_ids":[...]}` and
`include_details: true` (at most 20 IDs per call). Into each of those transactions in `transactions.json` merge
`notes` (use `""` when the connector returns none) and `tag_ids` (use `[]` when none), then run the planner again.
Only a plan with an empty `needDetails` may be applied.

## 4. Preview

Map category IDs to names (GetCategories). Show:

- **Matched orders** (`orders`): date, retailer, order link, transaction amount(s), then the items grouped by
  category with amounts. Mark items whose `source` is `fallback` so the user can spot ones to correct.
- **Changes** (`calls`): one line each, e.g. "split $52.23 → Groceries $40.10 · Pets $12.13" or
  "recategorize $21.55 → Groceries; add notes and tag".
- **Needs review** (`needsReview`): reason and order link.

Before the first real write of the session, run one UpdateTransactionSplits call from the plan with
`dry_run: true` (if the plan has any) and confirm the connector accepts it.

Then ask once: **Apply N changes to M transactions in Monarch?**

### Corrections before applying

If the user says an item belongs elsewhere, add `"<productId>": "<category id>"` to `categoryMap.products` in
`config/sync-config.json`; for a whole family of items, offer a keyword rule (`keywordRules`) or a Walmart category
path (`departments`) instead. Then rerun the planner and show the preview again.

## 5. Apply

Make the `calls` in order, exactly as given (`UpdateTransactionSplits` args: `transaction_id`, `splits` string;
`UpdateTransaction` args as given). Stop at the first error and report it with what was already applied.
After an order's calls have all succeeded, add its `synced` entry to `config/synced-orders.json`.

## 6. Needs review

Go through `needsReview` one at a time. Offer: pick one of the `candidateIds` (then build the change by rerunning the
planner with only that transaction kept for the order), skip for now, or mark the order as done without changes
(add it to `synced-orders.json` with an empty list). Never pick a candidate yourself.

## Re-sync of one order

Only on request. Check GetTransactionChangeHistory for each of its transactions; if anything was edited after the
sync tag was added, refuse and say what changed. Otherwise remove the order from `synced-orders.json`, remove the
sync tag from its transactions (UpdateTransaction with the remaining `tag_ids`), and plan again.
