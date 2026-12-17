# Verification and screenshots

The December 16, 2026 form and documentation checks used Node 24, Wrangler and Chrome. The local suite passed 82 automated tests and 10 browser regression tests, plus the browser walkthrough, theme and picker checks. Tests use saved bulletins, an isolated database and simulated delivery. No live subscriber or inbox is needed.

| Check | Result |
| --- | --- |
| Signup and confirmation | One simulated inbox message for a valid request. The confirmation link worked once and expired at 48 hours. The consent version and time were recorded. |
| Required fields | An empty lookup highlighted category, country, processing path and agreement. An empty signup also highlighted email. Neither required a priority date. The first invalid field received focus. |
| Email validation | Checked single addresses, plus tags, temporary providers and subdomains, missing or null MX records, IPv4 and IPv6 fallback, and temporary DNS failures. Only the domain went to the simulated DNS resolver. |
| Privacy and abuse protection | Stored link hashes matched emailed tokens. Queue and subscription schemas contained no raw token or rendered message. Confirmed, new and rate-limited requests returned the same response. The signup payload excluded the optional priority date. |
| Preference edits, recovery and deletion | Edited a confirmed selection, discarded its previous queued job, recovered a fresh management link, and deleted all rows, links and queued jobs for a verified address. Management links expired after 90 days. |
| Fixture publishing | An unchanged poll produced no revision. A new month with the same dates sent its alert. A correction reached only affected rows. Later USCIS guidance reached the remaining affected adjustment subscriber. |
| Delivery failure and unsubscribe | Quota exhaustion left work queued. Delivery resumed after simulated quota recovery. Unsubscribing while a job was queued removed it. An ambiguous outcome was held without resending. |
| Existing database | A migration test preserved the confirmed selection and queued alert while removing raw tokens and stored email bodies. |
| Browser | Verified desktop and 375px mobile, keyboard-only country lookup with visible focus, Chrome’s actual 200% page zoom and reflow across all five pages. Also checked dark appearance and local-only priority dates. |
| Email preview | Rendered at 320, 375, 540, 600 and 900 pixels in light and dark mode with images and network access disabled. The markup contained both chart dates, the verified sample USCIS cutoff, source links, and management links. |
| Menus and calendar | Compared panel colors, borders, type and corner radii with country search in both themes. Tested touch, keyboard, invalid dates, month and year navigation, cutoff comparisons and preference changes. |

Additional regression tests cover overlapping checks, out-of-order deliveries, damaged archives, incomplete charts, conflicting month labels and recovery after an interrupted send. Browser tests check the Eastern month boundary, country and column changes, and unsubscribe and deletion during a bulletin outage.

These checks use simulated delivery and saved source data. A passing test does not establish that either agency is currently reachable from the deployed Worker. See the [agency access review](../LAUNCH.md#agency-data-and-access) for source settings.

## Lookup and consent review

Family-sponsored is the only preselected preference. A red asterisk marks each required field, including the official column in manual mode. Browser tests cover click, tap and keyboard input. Correcting a field clears its own message. A signup can precede a lookup, and an incomplete email address does not block a lookup. Editing a selection or clearing the agreement hides the previous result. The Terms of Service link opens in the current tab and shows the version sent with a signup. External references open in a new tab.

Signup tests cover malformed addresses, temporary email providers and their subdomains, domains without a mail route, and DNS outages. Rejected requests left no pending signup, queued email or cooldown record. Existing readers could still recover their subscription after their domain appeared on the blocklist.

Desktop, 375px mobile and actual Chrome 200% zoom passed reflow checks. The keyboard test verified that Enter preserved the selected country and that a successful lookup moved focus to the results heading. The signup request contained the accepted terms version. The priority date stayed out of requests and browser storage. The Worker rejected missing or stale acceptance without creating a subscription or queuing email.

## Screenshots

The site opens in dark mode regardless of device settings. It remembers a reader’s light mode choice when browser storage is available. Both themes keep a blue focus indicator on the country search.

The site screenshots use a fixed December 16, 2026 browser clock and the saved bulletin’s original check time. The older check time explains the warning. The saved data has no USCIS chart choice. The signup error example simulates an available email service and intercepts submissions. Other site screenshots show mail paused locally.

The bulletin month test simulates January and February releases. It checks the Current and Upcoming tabs, the disabled “Coming Soon” state, keyboard navigation and the “New” badge on the first visit for each release. It also checks the default on each side of midnight Eastern and verifies the warning when January is missing.

- [Visa category menu](pilot/category.png) and [priority date calendar](pilot/calendar.png)
- [Desktop form before lookup](pilot/desktop.png)
- [All missing fields on an incomplete signup](pilot/validation.png)
- [EB-2 lookup for Nepal](eb2-nepal-lookup.png)
- [Mobile lookup](pilot/mobile.png)
- [Keyboard focus at Chrome 200% zoom](pilot/keyboard-200.png)
- Example email in light mode on [mobile](eb2-nepal.png) and [desktop](eb2-nepal-desktop.png)
- Example email in dark mode on [mobile](eb2-nepal-dark.png) and [desktop](eb2-nepal-desktop-dark.png)
- [Plain-text email](eb2-nepal.txt)

## Reproduce

Start the local Worker with `npm run dev`, then run the commands below in a second terminal.

```sh
npm test
npm run check
npm run build
node --test tests/ui-regression.mjs
node tests/browser-pilot.mjs
node tests/index-theme.mjs
node tests/pickers.mjs
npm run email:preview
node scripts/preview-email-browser.mjs
```

The browser scripts use the installed Chrome application and default to macOS’s standard Chrome path. Set `CHROME_PATH` to your executable if needed. Set `PILOT_TEST_ORIGIN` if your local Worker prints a port other than 8787. For example, run `export PILOT_TEST_ORIGIN=http://127.0.0.1:8803` before the browser commands if the local port is 8803.

Run from the repository root. `node tests/browser-pilot.mjs` refreshes the site screenshots under `previews/pilot/` and the README lookup image. The last two commands regenerate the separate example email and its screenshots. Review changed images before committing them.
