# Bulletin Watch

An independent Visa Bulletin pilot built with Astro, TypeScript, Cloudflare Workers and D1. Public hosting, the schedule, agency network checks and outgoing email are disabled by default. Use local fixtures to test the app.

## Run locally

Install [Node.js 24](https://nodejs.org/) and open a terminal in this project.

```sh
npm ci
npm run dev
```

Open the localhost address printed by Wrangler. This builds Astro and migrates a local D1 database. Run `npm run build` after editing Astro files. The lookup includes the bundled, previously verified bulletin. Its time stays tied to that check.

Choose a row, tick the Terms of Service checkbox, and select **Look up bulletin**. You can also request alerts for the selection before looking it up. The checkbox covers either action on that page. Only signup records the accepted terms version in D1. The confirmation email still requires a separate opt-in. For a new terms edition, update the text in `src/pages/terms.astro` and its effective date in `src/lib/terms.ts` together.

In another terminal, run the test mailbox, type checks and example email.

```sh
npm test
npm run check
npm run email:preview
open previews/eb2-nepal.html
```

The tests use fixture bulletins, an isolated database and a simulated inbox and MailApp. They deliver no real messages. [Test results and screenshots](previews/pilot-verification.md) are in `previews/`.

## Before opening the public pilot

- [ ] Enter your real operator name and a monitored contact address. Decide who handles privacy requests and deletion while the site is paused. Verify the published notice. Determine whether the intended audience or message classification requires a postal address or other disclosures. [Launch policy review](LAUNCH.md)
- [ ] Confirm access to both official sources from the deployment environment and verify the current edition. Keep automated access off for blocked or unresolved sources. The manual import workflow below is available. [Launch policy review](LAUNCH.md#agency-data-and-access)
- [ ] Confirm Workers and D1 are on **Free**, and use the existing dedicated Gmail account with Apps Script MailApp. Confirm that the account permits this use, check its quota and choose a small initial audience. Google currently lists 100 recipients per day for consumer accounts and per-use limits can be lower. [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) · [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) · [MailApp quotas](https://developers.google.com/apps-script/guides/services/quotas)
- [ ] Decide how to assist existing subscribers. The migration keeps confirmed preferences, removes legacy raw tokens, and invalidates old links. A confirmed subscriber can request a fresh link at **Manage email alerts**. Recovery opens one active selection and offers deletion of all subscriptions for the verified address.

## Configure the dedicated sender

For the existing sender, keep the same Apps Script deployment and secrets. To set up a new sender:

1. Sign in to [Apps Script](https://script.google.com/home) with the dedicated Gmail account, create a project, and paste [Code.gs](apps-script/Code.gs).
2. Run `openssl rand -hex 32 | pbcopy` on macOS to copy a random secret. Save it in your password manager and under **Project Settings → Script properties** as `MAILAPP_SECRET`.
3. Choose **Deploy → New deployment → Web app**. Set **Execute as** to **Me**, set access to **Anyone**, and authorize MailApp. The script verifies signed requests. For updates to existing code, choose **Deploy → Manage deployments → Edit → New version** to preserve the `/exec` URL. [Google deployment guide](https://developers.google.com/apps-script/guides/web)
4. Run the setup below. Enter the `/exec` URL and secret at the prompts. This saves an ignored private upload file locally. The deploy command uploads both as Worker secrets. Delete the local upload file after a successful deploy if you have saved the secret securely elsewhere.

```sh
npm run email:connect
```

## Enable public hosting explicitly

Only run these commands after the operator approves launch.

```sh
npx wrangler login
cp wrangler.jsonc .pilot.wrangler.jsonc
```

Edit the ignored `.pilot.wrangler.jsonc` in a text editor:

- Set `OPERATOR_NAME` and `OPERATOR_EMAIL` in `vars`. These are published on the privacy page.
- Set `workers_dev` to `true` and `PUBLIC_ENABLED` to `"true"`. Keep `preview_urls` false.
- Set `triggers.crons` to `["* * * * *"]`. Set each of `CHECK_STATE` and `CHECK_USCIS` to `"true"` only after confirming that source’s access rules and reachability. Set `MAIL_ENABLED` to `"true"` only after approving live mail.
- For a new Cloudflare account, create its database with `npx wrangler d1 create bulletin-watch` and copy its ID into `d1_databases`. Set `PUBLIC_ORIGIN` to that account’s actual HTTPS workers.dev URL. For the existing account, use the binding already in the template.

```sh
npm run deploy
```

Deployment validates the public flags and operator details, builds Astro, applies D1 migrations and publishes. Check the public **Sources & privacy** page and verify the operator contact before inviting readers.

## Operate the pilot

**Verify the one-minute schedule.** In Cloudflare, open **Workers & Pages → bulletin-watch → Settings → Triggers** and check for `* * * * *`. Deployment output also prints the schedule. The trigger uses UTC. With agency checks enabled, wait a few minutes and check these records. [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)

```sh
npx wrangler d1 execute DB --config .pilot.wrangler.jsonc --remote \
  --command "SELECT datetime(attempted_at / 1000, 'unixepoch') AS attempted_utc, outcome FROM source_check"
npx wrangler d1 execute DB --config .pilot.wrangler.jsonc --remote \
  --command "SELECT origin, datetime(until_ms / 1000, 'unixepoch') AS retry_utc FROM host_backoff"
```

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
