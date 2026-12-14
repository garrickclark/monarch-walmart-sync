# Design

Itemizes Walmart and Sam's Club purchases onto Monarch transactions: item lists in the notes, category splits
when an order spans several categories, and a sync tag. Monarch's own retail sync covers Amazon and Target only,
and its itemizing happens on Monarch's servers, so it can't simply be extended to other retailers.

## Architecture

Two halves, joined by a JSON file:

```
Firefox extension                          Claude Code (/walmart-sync)
─────────────────                          ───────────────────────────
reads your orders from walmart.com  ──►    Downloads/monarch-walmart-sync/   ──►  planner (pure TypeScript)
and samsclub.com with your login           walmart-sync-<date>[-site].json        + Monarch connector (MCP)
                                                                                  preview → your OK → writes
```

1. **Capture (extension).** In a background tab of the retailer's own site, the extension calls the site's
   order-history API the way the site's own page does, parses each order into a shared `Order` shape, and saves an
   export file. It never talks to Monarch.
2. **Apply (`/walmart-sync` skill in Claude Code).** Reads the recent export files, pulls candidate transactions
   through the official Monarch connector, runs the planner (`tools/plan-cli.ts` → `dist-cli/plan.mjs`), shows a
   preview, and after your approval makes exactly the connector calls the planner listed.

Why this split: no Monarch credentials or private Monarch API in the extension, and every Monarch write is
previewed and approved.

## Modules

| Path | Role |
|---|---|
| `src/core/types.ts`, `money.ts` | `Order`, `OrderLine`, `Transaction`; all money in integer cents |
| `src/core/match.ts` | Orders + transactions → matches, or Needs review (pure) |
| `src/core/split.ts` | Order + category map → recategorize or split lines (pure) |
| `src/core/notes.ts` | Renders and replaces the note block |
| `src/plan.ts` | Export + connector transactions + config → connector calls (`buildSyncPlan`), `mergeExports`, `checkConfig` |
| `src/retailers/orchestra.ts` | Parses Walmart/Sam's "orchestra" GraphQL responses |
| `src/retailers/list-orders.ts` | Pages through order history and fetches order details, politely |
| `src/retailers/sites.ts` | Built-in per-site request settings (fallback) |
| `src/retailers/learn.ts` | Learns current query IDs and headers from the site's own requests |
| `src/retailers/sign-in.ts`, `sign-in-retry.ts` | Sam's sign-in header; reload-and-retry on a stale sign-in |
| `src/retailers/diagnose.ts` | Privacy-safe request log for the popup's "Copy diagnostics" |
| `extension/src/` | Background script (export runs, schedule, notifications), in-page capture, popup, settings |
| `tools/plan-cli.ts` | Planner command line used by the skill |
| `tools/*.py` | Developer helpers to turn a recorded HAR into sanitized test fixtures |
| `.claude/skills/walmart-sync/SKILL.md` | The `/walmart-sync` procedure |

## Retailer data

- Walmart and Sam's Club share one platform ("orchestra" GraphQL, persisted queries over GET). `getOrder` is the
  same on both; `PurchaseHistoryV3` has a different query ID per site. Site headers: `x-o-bu`, `tenant-id`.
- Query IDs and headers are learned when you visit a site's orders page (the extension watches the page's own
  requests through `webRequest`); `sites.ts` holds fallbacks. Cookies, sign-in values and other secrets are never
  kept by the learner.
- Sam's needs an `authorization` header; cookies alone get `UNAUTHENTICATED`. The Sam's page keeps the token in its
  own `localStorage.authToken`. The capture code, running inside the Sam's page, reads it there and sends it only to
  samsclub.com. It is never stored by the extension, logged, exported or returned from the page.
- The pages renew a short-lived sign-in on each load, so a tab left open goes stale. Each export opens its own
  background tab and closes it afterwards. If the site refuses, the tab is reloaded once and the capture retried;
  still refused means signed out: the popup says so and a Firefox notification links to the site. Signing in is
  always done by the person.
- Politeness: pauses between requests, backs off on HTTP 429, and after a 429 that persists leaves that site alone
  for 12 hours. Orders older than two weeks are remembered and not fetched again.

## Parsing an order

- Line prices add up to the subtotal; subtotal + tax + fees + promotions (negative) = `grandTotal`;
  `grandTotal` + driver tip = card payment.
- Out-of-stock lines are listed but never charged and are dropped. Returned lines are kept when the total still
  includes them and dropped when it doesn't (the refund is a separate transaction).
- Reconciliation: the gap between `grandTotal` and lines + tax + fees must be explained by the listed promotions
  (part of a promotion may already be in the line prices). Anything else is reported as a problem, not guessed.
- Card amount comes from the payment text; when missing, total + tip. Credit and debit cards count; gift cards,
  EBT and Walmart Cash don't.
- Only Walmart online items carry a category path (`categoryPathId`); Sam's items and in-store receipts don't.

## Matching

- Merchant name contains Walmart/Sam's Club (bank variants such as `WAL-MART #1234` and `WM SUPERCENTER` included).
- Amount exact to the cent; charge date from 2 days before to 10 days after the order date.
- One charge for the whole order first; for split shipments, then one charge per shipment; then combinations of up
  to 3 charges that add up to the order.
- More than one candidate, none, or a charge that two orders both claim: nothing is written and the order goes to
  Needs review. The skill never picks a candidate for you.
- Pending transactions, split pieces of an already-split transaction, and transactions already carrying a sync tag
  are never matched. Optional `accountIds` in the config limits matching to chosen cards.

## Categories and splits

- Category of an item: your correction for that product → Walmart category path (longest mapped prefix) → keyword
  rule on the item name (first match) → the transaction's current category (marked `fallback` in the preview).
- Tax, fees and promotions are spread across items in proportion to price.
- One category → recategorize instead of splitting. The delivery tip goes to `tipCategoryId`, folded into an item
  category when it is the same one. Split lines of $0 are never written.

## Writing to Monarch

- Notes: a block starting `— Walmart sync —` / `— Sam's sync —` is added after any existing text; a re-sync replaces
  only that block.

  ```
  — Walmart sync — Order #2000123-45678 · https://www.walmart.com/orders/…
  2× Bananas  $1.24
  1× Paper towels 6pk  $8.97
  Tax $0.71 · Tip $5.00
  ```

- Tags `Walmart Sync` / `Sam's Sync` mark synced transactions. `config/synced-orders.json` lists synced orders and
  their transaction IDs, so they are skipped next time.
- Connector calls used: `GetTransactions`, `UpdateTransaction` (notes, tags, category), `UpdateTransactionSplits`
  (per-split category and tags; `dry_run` once per session before the first real write), `GetCategories`,
  `GetTags`, `CreateTag` (setup only, with your OK), `GetTransactionChangeHistory` (re-sync check).
- Re-sync of one order only on request, and refused if the transaction was edited by hand after the sync.

## Exports

- Popup: "Export orders now" (both sites), "Walmart only", "Sam's Club only", look-back days, and an optional daily
  automatic export. A one-site export is saved as `walmart-sync-<date>-<retailer>.json` so it never overwrites a
  full export.
- `/walmart-sync` passes every export from the last 7 days to the planner, which merges them: the newest copy of an
  order wins, and a problem is dropped once any export read that order.

## Privacy

- The extension talks only to walmart.com and samsclub.com. No telemetry, analytics or remote configuration.
- Diagnostics record request paths and header names, never values, cookies or order details.
- Your own data stays out of the repository: `config/sync-config.json` (your category and tag IDs),
  `config/synced-orders.json`, `captures/` (raw recordings) and build output are gitignored. Test fixtures are
  sanitized (fake order numbers, product names, item IDs and dates).

## Not supported yet

- Refunds: matching, notes and splits handle `kind: "refund"`, but the parser doesn't produce refund orders yet
  (no sample of a refund response recorded).
- Orders paid with a gift card or another payment method that isn't in Monarch show as "no matching transaction".
- Candidate transactions are found by searching Monarch for "Walmart" and "Sam's Club"; a bank descriptor Monarch
  didn't clean up into one of those names can be missed.
- If Walmart changes its site, capture can break until the parser or built-in settings are updated.
