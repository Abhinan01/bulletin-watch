# Pilot verification

Pre-launch check on November 27, 2026 with Node 24, Wrangler 4.169.0 and Chrome. The public workers.dev route and minute trigger were paused before tests. Deploying the updated Worker and migrating production subscriptions require operator approval.

| Check | Result |
| --- | --- |
| Signup and confirmation | One simulated inbox message for a valid request. The confirmation link worked once and expired at 48 hours. The consent version and time were recorded. |
| Privacy and abuse protection | Stored link hashes matched emailed tokens. Queue and subscription schemas contained no raw token or rendered message. Confirmed, new and rate-limited requests returned the same response. The signup payload excluded the optional priority date. |
| Preference edits, recovery and deletion | Edited a confirmed selection, discarded its previous queued job, recovered a fresh management link, and deleted all rows, links and queued jobs for a verified address. Management links expired after 90 days. |
| Fixture publishing | An unchanged poll produced no revision. A new month with the same dates sent its alert. A correction reached only affected rows. Later USCIS guidance reached the remaining affected adjustment subscriber. |
| Delivery failure and unsubscribe | Quota exhaustion left work queued. Delivery resumed after simulated quota recovery. Unsubscribing while a job was queued removed it. An ambiguous outcome was held without resending. |
| Existing database | Local Wrangler applied all eight migrations. A populated legacy-fixture migration preserved the confirmed selection and revision job while removing raw tokens and outbox bodies. |
| Browser | Verified desktop and 375px mobile, keyboard-only country lookup with visible focus, Chrome’s actual 200% page zoom and reflow across all four pages. Also checked dark appearance and local-only priority dates. |
| Email preview | Rendered at 375px with images disabled. The markup contained both chart dates, the verified sample USCIS cutoff, source links, and management links. |
| Public pause | Cloudflare reported no public route or cron changes remaining to apply, and the public URL returned HTTP 404. |

The automated suite uses a test inbox in memory, an isolated database and a simulated Google relay. Browser requests stayed local. No live emails were sent. Production D1 remained on the previous schema during this pre-launch test. Agency automation remains off pending the [access review](../LAUNCH.md#agency-data-and-access).

## Screenshots

- [Desktop lookup](pilot/desktop.png)
- [Mobile lookup](pilot/mobile.png)
- [Keyboard focus at Chrome 200% zoom](pilot/keyboard-200.png)
- [Rendered example email](eb2-nepal.png) and [plain text](eb2-nepal.txt)

## Reproduce

Start the local Worker with `npm run dev`, then run the commands below in a second terminal.

```sh
npm test
npm run check
npm run build
node tests/browser-pilot.mjs
npm run email:preview
```

The browser script uses the installed Chrome application and defaults to macOS’s standard Chrome path. Set `CHROME_PATH` to your executable if needed. Set `PILOT_TEST_ORIGIN` if your local Worker prints a port other than 8787.
