# Bulletin Watch

A free, independent U.S. Visa Bulletin tracker. Look up Dates for Filing and Final Action Dates by visa category and country of chargeability, then opt in to email updates for that selection.

[Live app](https://bulletin-watch.bulletin-watch.workers.dev/) · [Sample email](previews/eb2-nepal.png) · [Operator guide](docs/operations.md)

![Bulletin Watch lookup for EB-2, Nepal, showing both cutoff dates and the matching USCIS filing chart](previews/eb2-nepal-lookup.png)

*Example lookup from the November 2026 edition. Use the live app for the latest verified bulletin.*

## What it does

- Shows both official chart entries alongside the selected month, chargeability column, source links, and verification time. Adjustment of status lookups include the USCIS chart and matching cutoff when verified.
- Sends each new monthly bulletin to confirmed subscribers, even when their dates stay the same. Corrections and later USCIS announcements reach affected subscribers. A persistent delivery queue prevents duplicate jobs and respects sender quotas.
- Keeps the optional priority date in the browser. Email alerts require double opt-in and include links to manage preferences and unsubscribe.

## How it works

```mermaid
flowchart LR
    Reader --> Web["Astro lookup and signup"]
    Web --> Worker["Cloudflare Worker"]
    Sources["State Department and USCIS"] --> Worker
    Worker --> D1["D1 snapshots and email queue"]
    Worker --> Mail["Google Apps Script MailApp"]
    Mail --> Reader
```

The Worker serves the site and checks enabled sources on a one-minute schedule. It compares chart facts, ignoring unrelated page edits. When a source is unavailable, the last verified entries keep their original verification date. The pilot uses verified manual imports for State Department updates while automated access is unavailable.

## Quick start

With Node.js 24 installed, run these commands from the repository root.

```sh
npm ci
npm run dev
```

Open the localhost URL printed by Wrangler. The command builds Astro and applies migrations to a local D1 database. The local configuration uses a previously verified bulletin and leaves outgoing email and scheduled source checks disabled.

```sh
npm test
npm run check
npm run build
npm run email:preview
```

Open `previews/eb2-nepal.html` to read the rendered example. The automated tests simulate the mailbox and source changes. [Browser verification and screenshots](previews/pilot-verification.md)

Use the [operator guide](docs/operations.md) for deployment, secrets, source monitoring, and pausing email. See [LAUNCH.md](LAUNCH.md) for pilot policies and source access details.
