# Operate Bulletin Watch

Run these commands from the project root. For a local preview, follow the [quick start](../README.md#quick-start).

## How updates reach subscribers

The Worker reads the State Department index and its linked editions through Cloudflare Browser Run. It checks the USCIS filing charts separately. D1 stores the last verified entries and their check times. The Worker compares bulletin facts so unrelated page edits do not generate alerts.

Each new bulletin creates an update for confirmed subscribers, including rows whose dates stayed the same. Corrections and USCIS updates reach only affected selections. A delivery queue keeps email work separate from source checks. Google Apps Script sends each message individually.

## Signup checks and troubleshooting

Lookup runs in the browser. Both actions require a preference group, category, country or official column, processing path and agreement to the terms. Only signup requires email. The optional priority date stays out of requests. A visitor can request alerts directly when both entries are verified and signup is available.

The browser checks the form and the Worker independently validates the signup. For a support request, ask which message appeared. Never request a priority date, private link or copy of the form payload.

| What happened | What to check |
| --- | --- |
| Fields are highlighted | Correct every marked field, starting with the first. Check for a missing category, an unselected country or column, a blank processing path, a malformed date or an unchecked agreement. |
| The Worker returned 400 | Check the address, selection and accepted terms version. Refresh an old tab and review the current terms. |
| The address was rejected (422) | Check the spelling of the domain after @, the temporary provider list and the domain’s mail records. A browser-side rejection can occur before any signup request. |
| Signup is unavailable (503) | Check mail settings and service availability. A temporary DNS failure also returns 503. Retry later. |
| No message after a 202 response | Check spam, the shared request limit and the mail queue. This response is the same for new, existing and rate-limited addresses. It does not confirm delivery or disclose subscription status. |

Signup and management link requests share a limit of one per address and 30 across the service in a rolling hour. A new accepted request for the same pending selection replaces the old confirmation link and restarts the 48-hour window. An already confirmed selection receives a management link instead. **Manage alerts** checks address syntax but skips the new signup domain checks. Existing readers can still recover access, unsubscribe or delete their subscriptions.

### How domain checks work

The [bundled domain list](https://github.com/mziyut/disposable-email-domains-js) and [additional rules](../src/lib/disposable.ts) cover known temporary providers and their subdomains. No subscriber data goes to the list maintainer. The list can miss new providers or include a legitimate domain. To refresh the package, run `npm install --save-exact --ignore-scripts disposable-email-domains-js@latest`, review the dependency and lockfile changes, and run the [verification steps](../previews/pilot-verification.md#reproduce) before deploying.

The Worker sends only the domain to [Cloudflare DNS](https://developers.cloudflare.com/1.1.1.1/encryption/dns-over-https/make-api-requests/dns-json/). It checks MX first, then A and AAAA if MX is absent. A [null MX](https://www.rfc-editor.org/rfc/rfc7505.html) explicitly declines mail. A rejected domain or failed DNS lookup creates no pending subscription, request limit record or queued message. A valid route cannot establish inbox access. The reader must confirm on the site.

## Before deploying

- [ ] Run the [local checks](../previews/pilot-verification.md#reproduce). Confirm the [required fields](../previews/pilot/validation.png), signup before lookup, and recovery for an existing subscription. Use the local simulated relay for tests.
- [ ] When revising the terms, update [TERMS_VERSION](../src/lib/terms.ts) to the effective date and release the site and Worker together. The page displays this date and the Worker checks it on new requests. Preserve existing consent records.
- [ ] Enter your real operator name and a monitored contact address. Decide who handles privacy requests and deletion while the site is paused. Verify the published notice. Determine whether the intended audience or message classification requires a postal address or other disclosures. [Launch policy review](../LAUNCH.md)
- [ ] Confirm access to both official sources from the deployment environment and verify the current edition. Keep the `BROWSER` binding from the template. Browser Run uses the Workers Free allowance, without an API key. [Launch policy review](../LAUNCH.md#agency-data-and-access)
- [ ] Confirm Workers and D1 are on **Free**, and use the existing dedicated Gmail account with Apps Script MailApp. Confirm that the account permits this use, check its quota and choose a small initial audience. Google currently lists 100 recipients per day for consumer accounts and per-use limits can be lower. [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) · [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) · [MailApp quotas](https://developers.google.com/apps-script/guides/services/quotas)
- [ ] Decide how to assist existing subscribers. The migration keeps confirmed preferences, removes legacy raw tokens, and invalidates old links. A confirmed subscriber can request a fresh link at **Manage alerts**. Recovery opens one active selection and offers deletion of all subscriptions for the verified address.

## Configure the dedicated sender

For the existing sender, keep the same Apps Script deployment and secrets. Follow these steps for a new sender.

1. Sign in to [Apps Script](https://script.google.com/home) with the dedicated Gmail account, create a project, and paste [Code.gs](../apps-script/Code.gs).
2. Run `openssl rand -hex 32 | pbcopy` on macOS to copy a random secret. Save it in your password manager and under **Project Settings → Script properties** as `MAILAPP_SECRET`.
3. Choose **Deploy → New deployment → Web app**. Set **Execute as** to **Me**, set access to **Anyone**, and authorize MailApp. The script verifies signed requests. For updates to existing code, choose **Deploy → Manage deployments → Edit → New version** to preserve the `/exec` URL. [Google deployment guide](https://developers.google.com/apps-script/guides/web)
4. Run the setup below. Enter the `/exec` URL and secret at the prompts. This saves an ignored private upload file locally. The deploy command uploads both as Worker secrets. Delete the local upload file after a successful deploy if you have saved the secret securely elsewhere.

```sh
npm run email:connect
```

## Enable public hosting explicitly

Only run these commands after the operator approves launch. Create the private configuration once. If it already exists, keep its deployment settings.

```sh
npx wrangler login
cp -n wrangler.jsonc .pilot.wrangler.jsonc
```

Edit the ignored `.pilot.wrangler.jsonc` in a text editor.

- Set `OPERATOR_NAME` and `OPERATOR_EMAIL` in `vars`. These are published on the privacy page.
- Set `workers_dev` to `true` and `PUBLIC_ENABLED` to `"true"`. Keep `preview_urls` false.
- Set `triggers.crons` to `["*/10 * * * *"]`. The `CHECK_STATE` and `CHECK_USCIS` variables control source checks independently. The Worker checks each source’s robots rules before fetching its bulletin pages and honors retry delays. Set `MAIL_ENABLED` to `"true"` only after approving live mail.
- For a new Cloudflare account, create its database with `npx wrangler d1 create bulletin-watch` and copy its ID into `d1_databases`. Set `PUBLIC_ORIGIN` to that account’s actual HTTPS workers.dev URL. For the existing account, use the binding already in the template.

```sh
npm run deploy
```

Deployment validates the public flags and operator details, builds Astro, applies D1 migrations and publishes. Check the public **Sources & privacy** page and verify the operator contact before inviting readers.

## Monitor the service

**Verify the schedule.** In Cloudflare, open **Workers & Pages → bulletin-watch → Settings → Triggers** and check for `*/10 * * * *`. The UTC trigger runs all week to process queued mail. The Worker uses New York time to decide when to check both agencies. On weekdays it checks on the hour and half hour on days 1–10 and the last five calendar days, and every 10 minutes in between. From Saturday midnight to Monday midnight Eastern, the source timestamp stays unchanged. After the next weekday check, inspect these records. [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)

```sh
npx wrangler d1 execute DB --config .pilot.wrangler.jsonc --remote \
  --command "SELECT datetime(attempted_at / 1000, 'unixepoch') AS attempted_utc, outcome FROM source_check"
npx wrangler d1 execute DB --config .pilot.wrangler.jsonc --remote \
  --command "SELECT origin, datetime(until_ms / 1000, 'unixepoch') AS retry_utc FROM host_backoff"
npx wrangler d1 execute DB --config .pilot.wrangler.jsonc --remote \
  --command "SELECT day, used_ms, datetime(retry_at / 1000, 'unixepoch') AS retry_utc FROM state_browser"
```

**Read the results.** A successful run shows `verified`. A partial check names the source that failed. A stale `checking` value warrants a look at Workers → Metrics for CPU errors. Check the public [bulletin response](https://bulletin-watch.bulletin-watch.workers.dev/api/bulletins) for each edition’s `verifiedAt` and the separate USCIS timestamps. A new overall timestamp alone does not prove both sources succeeded.

**Stay on Free.** The browser only requests public State documents. It spaces calls at least 11 seconds apart and stops starting new requests at 540,000 measured browser milliseconds per UTC day. The [account allowance](https://developers.cloudflare.com/browser-run/limits/) is 600,000 ms shared with other uses. Access denials, quota limits and unrecognized tables preserve the last complete bulletin. The next scheduled check retries when allowed. USCIS and queued email can continue independently. To pause State checks alone, set `CHECK_STATE` to `"false"` in the private config and redeploy.

**Inspect failed checks.** Compare the attempted timestamp above with the last verified time on the site. Check the host backoff before retrying. An unavailable source preserves its last verified facts. If permitted, save the official index and linked bulletin HTML in a browser and import the pages using the actual check time, including its time zone. Omit the upcoming file when the official index lists none. The USCIS file is optional. The command defaults to local D1. For a separately approved production import, add `--remote --config .pilot.wrangler.jsonc` after confirming the target binding. [State Department index](https://travel.state.gov/content/travel/en/legal/visa-law0/visa-bulletin.html) · [USCIS chart choices](https://www.uscis.gov/visabulletininfo)

```sh
npm run bulletin:import -- --index /path/to/index.html \
  --current /path/to/current.html --upcoming /path/to/upcoming.html \
  --uscis /path/to/uscis.html --checked-at "$CHECKED_AT"
```

To apply only verified USCIS chart choices from saved official HTML, use the command below. This retains the State Department chart data and its verification time.

```sh
npm run bulletin:import -- --uscis-only --uscis /path/to/uscis.html --checked-at "$CHECKED_AT"
```

**Pause all outgoing email.** Set `MAIL_ENABLED` to `"false"` in `.pilot.wrangler.jsonc` and run `npm run deploy`. That pauses confirmations, management messages and alerts while keeping lookup and valid unsubscribe links available. A message already in flight may finish. MailApp exhaustion queues work for retry and reserves its last ten available slots for confirmation and management messages. Ambiguous send outcomes stay held.

**Pause public access and the schedule.** Use the checked-in disabled configuration to remove both triggers. It points to the existing Bulletin Watch account and Worker. For a new account use an equivalent paused copy of its own config. Public links are unavailable while paused. The operator should handle urgent removal requests and review cleanup during a long pause.

```sh
npx wrangler triggers deploy --show-diff
```
