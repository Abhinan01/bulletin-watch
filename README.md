# Bulletin Watch

Look up both cutoff dates in the U.S. Visa Bulletin for your visa category and country of chargeability. Compare your priority date privately, or get free email alerts when a new bulletin is published.

**[Look up your dates](https://bulletin-watch.bulletin-watch.workers.dev/)** · [Reading guide](https://bulletin-watch.bulletin-watch.workers.dev/guide/) · [Manage alerts](https://bulletin-watch.bulletin-watch.workers.dev/manage/)

![Example lookup showing both EB-2 cutoffs for Nepal and the status of the USCIS chart choice](previews/eb2-nepal-lookup.png)

*Local example using the saved December 2026 bulletin. Email is disabled in this preview. Check the month and last successful source check on the website for the latest dates.*

## Find your row

1. Choose **Current** for this month or **Upcoming** for next month. The Upcoming tab says **Coming Soon** until we verify the next bulletin.
2. **Family-sponsored** is selected by default. Switch to **Employment-based** if needed, then choose your exact visa category. Some categories, including EB-3 Other Workers, have separate rows.
3. Search for your country of chargeability, usually your country of birth. Check the official column shown below the field. If you already know the column, select **Choose chart column**.
4. Select your processing path. For a private comparison, enter your priority date in MM/DD/YYYY format or use the calendar. This date is optional and stays in your browser, even if you subscribe.
5. Review the [Terms of Service](https://bulletin-watch.bulletin-watch.workers.dev/terms/). If you agree, check the box. Select **Look up bulletin** to see both charts. Repeat the lookup after changing a selection.

A red asterisk (\*) marks required fields. Only email alerts require an email address. If you miss a field or enter an invalid value, the form [highlights all the fields to correct](previews/pilot/validation.png) and moves to the first one. Each message clears as you correct that field.

## Read the results

| Chart | What it shows |
| --- | --- |
| Dates for Filing | The cutoff for the filing or document stage, depending on your processing path. |
| Final Action Dates | When a visa number may be available for your row. |

If the chart lists a date, your priority date must be **earlier** than that date. An exact match does not count. **Current (C)** means there is no date cutoff for that entry. **Unavailable (U)** means no visa numbers are available for that entry.

For adjustment of status, look for **Your Filing Chart** in the results and email. We mark the row once we verify which chart USCIS uses for your category that month and what it lists for your selection. For consular processing, follow the instructions the National Visa Center sends you.

## Follow your selection by email

You can sign up before or after a lookup. Complete the same required fields and accept the terms.

1. Enter an email address you control and select **Email me when this changes**.
2. Open the confirmation email and select **Review and confirm**.
3. On the page that opens, select **Confirm email alerts** within 48 hours of your request.

If the address is rejected, check the spelling after @. We block known temporary email services and domains without a mail route. If signup is temporarily unavailable, try again later.

If no message arrives, check your spam or junk folder. Wait an hour before requesting another link and use the newest one. If you already follow that selection, look for a management link instead.

Your subscription continues across months until you unsubscribe or delete it. You receive every new monthly bulletin, even when both dates stay the same. You also receive corrections affecting your row and, for adjustment of status, updates to the relevant USCIS filing chart.

Each alert includes both entries, changes from the previous month when available, applicable notes and official links. Corrections compare the original and revised entries for the same month.

See the same example alert on [mobile](previews/eb2-nepal.png) or [desktop](previews/eb2-nepal-desktop.png). You can also preview [dark mode on mobile](previews/eb2-nepal-dark.png), [dark mode on desktop](previews/eb2-nepal-desktop-dark.png) or the [plain-text email](previews/eb2-nepal.txt).

Use the private links in an alert to edit preferences, unsubscribe from that selection or delete all subscriptions for your address. Management links expire after 90 days. If you lose a link or it expires, [request a new one](https://bulletin-watch.bulletin-watch.workers.dev/manage/). You can still manage an existing subscription if your email domain is later blocked for new signups.

## Sources and timing

We check the [State Department Visa Bulletin](https://travel.state.gov/content/travel/en/legal/visa-law0/visa-bulletin.html) and [USCIS filing charts](https://www.uscis.gov/visabulletininfo) separately. Checks run on weekdays in Eastern time, every 30 minutes during the first 10 and last 5 days of the month and every 10 minutes in between. Weekend updates wait until Monday. Source outages and email limits can delay alerts.

Bulletin Watch is independent of both agencies. A date comparison cannot determine eligibility or predict an interview or approval. Verify time-sensitive information directly with the agencies.

[Sources and privacy](https://bulletin-watch.bulletin-watch.workers.dev/sources/#privacy) · [Contact Bulletin Watch](https://bulletin-watch.bulletin-watch.workers.dev/sources/#operator-contact)

<details>
<summary>Development and deployment</summary>

## Quick start

Bulletin Watch uses Astro, TypeScript and CSS, with a Cloudflare Worker, D1 and Google Apps Script MailApp. With Node.js 24 installed, run these commands in the repository root.

```sh
npm ci
npm run dev
```

Open the local URL printed by Wrangler. This builds the site, applies local D1 migrations and uses a previously verified bulletin. The default configuration disables outgoing email and scheduled source checks.

In another terminal, run the checks and generate a local example email.

```sh
npm test
npm run check
npm run build
npm run email:preview
```

Open `previews/eb2-nepal.html` in a browser. The preview uses example data and inactive subscription links. To check both themes and save phone and desktop screenshots using Chrome, run `node scripts/preview-email-browser.mjs`. Set `CHROME_PATH` if Chrome is installed outside the default macOS location.

[Browser checks and screenshots](previews/pilot-verification.md) · [Operations guide](docs/operations.md) · [Deployment checklist](LAUNCH.md)

</details>
