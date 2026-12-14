# Walmart & Sam's Club itemizer for Monarch

Puts your Walmart and Sam's Club orders into [Monarch](https://www.monarch.com/), item by item. Each matched
transaction gets:

- the order's item list and a link to the order in its notes,
- category splits when the order covers more than one category (groceries, household, pets, …), or a new
  category when it all belongs to one,
- a `Walmart Sync` or `Sam's Sync` tag.

Monarch does this itself for Amazon and Target. This project does it for Walmart.com (delivery, pickup,
shipping and in-store receipts) and Sam's Club (online and in-club).

Nothing is written to Monarch until you've seen a preview and said yes.

## How it works

1. **A Firefox extension** reads your order history from walmart.com and samsclub.com while you're signed in,
   and saves it as a file in `Downloads/monarch-walmart-sync/`. It talks to nothing else.
2. **`/walmart-sync` in [Claude Code](https://claude.com/claude-code)** reads that file, finds the matching
   transactions in Monarch through Monarch's official connector, shows you what it would change, and applies it
   when you approve.

More detail in [docs/DESIGN.md](docs/DESIGN.md).

## What you need

- Firefox 142 or newer
- Node.js 22 or newer
- Claude Code, signed in with a Claude account that has the **Monarch connector** enabled
  (claude.ai → Settings → Connectors)
- A Monarch account, and a Walmart and/or Sam's Club account

## Setup

### 1. Build

```sh
git clone <this repository>
cd monarch-walmart-sync
npm install
npm run build
```

This builds the extension into `dist/` and the planner into `dist-cli/`.

### 2. Load the extension in Firefox

**To try it:** open `about:debugging` → **This Firefox** → **Load Temporary Add-on…** and pick
`dist/manifest.json`. A temporary add-on is removed when Firefox restarts, and so is the daily export.

**To keep it installed:** sign it with Mozilla as an unlisted (private) add-on. It's free and it isn't published:

1. Change the add-on ID in `extension/static/manifest.json` (`browser_specific_settings.gecko.id`) to one of your
   own, such as `walmart-itemizer@<your-name>.example`, then `npm run build`.
2. Create API credentials at <https://addons.mozilla.org/developers/addon/api/key/>.
3. `npx web-ext sign --source-dir dist --channel unlisted --api-key <issuer> --api-secret <secret>`
4. Open the `.xpi` it saves in `web-ext-artifacts/` with Firefox to install it.

### 3. First export

1. Sign in to walmart.com and samsclub.com in Firefox, and visit each site's **Orders** page once. The extension
   learns the sites' current settings from those pages.
2. Click the extension's toolbar button → **Export orders now**. Firefox asks once for access to walmart.com and
   samsclub.com. The first export looks back 90 days (changeable in the popup) and can take a few minutes; you can
   close the popup while it runs.

Use **Walmart only** / **Sam's Club only** to export one site, and tick **Export automatically once a day** to
keep the file fresh.

### 4. First sync

Start Claude Code in this folder and run `/walmart-sync`. The first time, it sets up `config/sync-config.json`
with you:

- it proposes which of your Monarch categories to use for groceries, household, pets, personal care, home and
  shopping items, and you adjust them;
- it asks before creating the `Walmart Sync` and `Sam's Sync` tags.

Then it shows the preview. Say yes to apply it.

To use `/walmart-sync` from Claude Code started in other folders, link the skill into your personal skills folder:

```sh
# macOS / Linux
ln -s "$PWD/.claude/skills/walmart-sync" ~/.claude/skills/walmart-sync
```

```powershell
# Windows (PowerShell)
New-Item -ItemType Junction -Path "$env:USERPROFILE\.claude\skills\walmart-sync" -Target "$PWD\.claude\skills\walmart-sync"
```

## Day to day

Export (or let the daily export run), then run `/walmart-sync`. Each run:

- shows matched orders with their items grouped by category, the exact changes, and orders that need your review;
- skips orders it has already synced (listed in `config/synced-orders.json`) and transactions already tagged;
- leaves orders alone when their charge is still pending, and picks them up on a later run.

**Fixing a category:** tell Claude where an item belongs. It saves the correction in your config (for that
product, or as a rule for every item whose name contains a word) and shows the preview again.

**Needs review:** an order with no matching charge, or more than one possible match, is never guessed at. You
pick the right transaction, skip it, or mark the order done without changes.

**"You're signed out" from Sam's Club or Walmart:** sign in on the site and export again. The extension refreshes
an expired page sign-in by itself; it only asks when you're actually signed out.

**"Limiting requests (HTTP 429)":** the site wants a break. The extension leaves that site alone for 12 hours.
Avoid running several exports back to back.

## Privacy

- The extension only talks to walmart.com and samsclub.com. No analytics, telemetry or remote configuration.
- Your Sam's Club sign-in is read and used inside the Sam's Club page only. It is never stored, logged or exported.
- The export file contains your orders (items, prices, dates, order numbers). It stays in your Downloads folder.
- Monarch is reached only through the official Monarch connector in Claude Code, and only after you approve.
- `config/` (your Monarch category and tag IDs, synced orders) is gitignored.
- **Copy diagnostics** in the popup copies request paths and header names only, never values, cookies or order
  details.

## Not supported yet

- **Refunds and returns** aren't itemized; refund transactions are left as they are.
- **Orders paid with a gift card** or a card that isn't in Monarch show as "no matching transaction".
- Charges are looked up by searching Monarch for "Walmart" and "Sam's Club". A charge whose merchant Monarch
  didn't clean up into one of those names can be missed.
- Walmart and Sam's Club can change their sites at any time, which can break the export until this is updated.

## Development

```sh
npm test            # unit tests (Vitest)
npm run typecheck   # TypeScript
npm run build       # extension → dist/, planner → dist-cli/
npm run lint:ext    # web-ext lint of dist/
npm start           # run Firefox with the extension loaded
```

The parsing, matching and splitting logic is pure TypeScript under `src/` and is built test-first against sanitized
recordings in `test/fixtures/`. `tools/*.py` turn a browser HAR recording into such fixtures (fake order numbers,
product names and IDs); keep raw recordings in `captures/`, which is gitignored.

## Disclaimer

Not affiliated with or endorsed by Walmart, Sam's Club, Monarch or Anthropic. It reads your own order history
using your own sign-in, through the same requests the retailers' websites make; check that this fits the
retailers' terms of use for you. Use at your own risk.

## License

[MIT](LICENSE)
