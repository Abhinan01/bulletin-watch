# Bulletin Watch

A free, independent U.S. Visa Bulletin tracker. Look up Dates for Filing and Final Action Dates by visa category and country of chargeability, then opt in to email updates for that selection.

[Live app](https://bulletin-watch.bulletin-watch.workers.dev/) · [Sample email](previews/eb2-nepal.png) · [Operator guide](docs/operations.md)

![Bulletin Watch lookup for EB-2, Nepal, showing both cutoff dates and the matching USCIS filing chart](previews/eb2-nepal-lookup.png)

*Example lookup comparing November and December 2026. Use the live app for the latest verified bulletin.*

## What it does

- Opens in dark mode and remembers an explicit choice of light or dark on the same device. The lookup compares the selected month with the previous calendar month when both are verified.
- The Current and Upcoming tabs show only those two editions. Upcoming becomes available when verified and shows a “New” badge on the first visit for each release in that browser. It becomes the default on the first of its month in Eastern time. Reload an open page to pick up the change.
- Shows both official chart entries alongside the selected month, chargeability column, source links, and verification time. Adjustment of status lookups include the USCIS chart and matching cutoff when verified.
- Sends each new monthly bulletin to confirmed subscribers, even when their dates stay the same. Corrections and later USCIS announcements reach affected subscribers. A persistent delivery queue prevents duplicate jobs and respects sender quotas.
- Keeps the optional priority date in the browser. Email alerts require double opt-in and include links to manage preferences and unsubscribe.

## How it works

```mermaid
flowchart LR
    Reader --> Web["Astro lookup and signup"]
    Web --> Worker["Cloudflare Worker"]
    State["State Department"] --> Browser["Cloudflare Browser Run"] --> Worker
    USCIS --> Worker
    Worker --> D1["D1 snapshots and email queue"]
    Worker --> Mail["Google Apps Script MailApp"]
    Mail --> Reader
```

The Worker checks both agencies on weekdays in Eastern time. It checks every 30 minutes during the first 10 and last 5 calendar days of the month and every 10 minutes in between. Mail processing runs all week.

Cloudflare Browser Run reads the [State Department index](https://travel.state.gov/content/travel/en/legal/visa-law0/visa-bulletin.html) and its linked editions directly. The Worker checks the [USCIS announcement](https://www.uscis.gov/visabulletininfo) separately. It compares chart facts, ignoring unrelated page edits. A failed check keeps the last verified entries and their original verification time. No always-on computer, third-party bulletin feed or AI service is required.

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
