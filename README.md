# Bulletin Watch

An independent U.S. immigrant Visa Bulletin reference built with Astro, TypeScript, a Cloudflare Worker and D1. The public workers.dev site uses a dedicated Google Apps Script MailApp sender. Local development uses its own D1 database and sends email only when local relay credentials are supplied.

[Public site](https://bulletin-watch.bulletin-watch.workers.dev) · [State Department index](https://travel.state.gov/content/travel/en/legal/visa-law0/visa-bulletin.html) · [USCIS filing charts](https://www.uscis.gov/visabulletininfo)

## Run locally

Install Node 24 and use the repository’s Wrangler configuration.

```sh
npm ci
npm run dev
```

Open the local URL printed by Wrangler. This command builds Astro and applies local D1 migrations. Rebuild after editing Astro files. The bundled State Department snapshot covers November and December 2026 and retains its original verification time. USCIS choices appear only when verified for the selected group and month.

```sh
npm run check
npm test
npm run email:preview
open previews/eb2-nepal.html
```

The example uses July 2030, EB-2, Nepal and adjustment of status. Both the HTML and the companion text file are clearly labeled and live outside the deployed assets. Tests use an isolated database and simulated mail services. They send no real email.

## One-minute checker

Deploying this configuration installs the single `* * * * *` Cron Trigger. Each tick checks the official sources independently, honoring robots rules, validators, backoff and Retry-After. Unclear or blocked sources keep their last verified data and time. The first successful poll establishes a baseline. Later verified publications create monthly alerts, relevant row corrections and adjustment-of-status chart updates. Queued mail can continue going out on an unchanged or failed source check. Subscribers’ country choices are resolved against each edition’s columns.

Automated access to official pages can return HTTP 403. For an operator-assisted check, save the official index and the monthly HTML files it links to. Optionally save the USCIS page containing the decisions. Supply the actual time you checked the pages, including zone. Omit optional files when unavailable. The importer defaults to local D1. Add `--remote` only when publishing an official check to production.

```sh
npm run bulletin:import -- --index /path/to/index.html \
  --current /path/to/current.html --upcoming /path/to/upcoming.html \
  --uscis /path/to/uscis.html --checked-at "$CHECKED_AT"
```

## Set up the dedicated MailApp sender

1. Sign into the dedicated Google account you want subscribers to see as the sender. Create a project in [Google Apps Script](https://script.google.com/home) and paste [Code.gs](apps-script/Code.gs) into its editor.
2. Generate a random secret in a password manager. On macOS, `openssl rand -hex 32 | pbcopy` copies one without printing it. In Apps Script **Project Settings → Script properties**, set `MAILAPP_SECRET` to that value.
3. Choose **Deploy → New deployment → Web app**. Execute as the dedicated owner, allow access by **Anyone**, and authorize MailApp for that account. Copy the deployed URL ending in `/exec`. The script authenticates the Worker’s signed POST before any send. For script changes, publish a new version under **Manage deployments**.
4. For a private local integration test, set `MAILAPP_URL` and `MAILAPP_SECRET` in the ignored `.dev.vars` file, together with `MAIL_ENABLED="true"` and `PUBLIC_ORIGIN="https://bulletin-watch.bulletin-watch.workers.dev"`. Use an inbox you control. Links target the configured public origin. Local automated tests exercise confirmation and management against local D1 without contacting Google.

### Public deployment

The following commands change the public Worker. In the intended Cloudflare Workers Free account, retain the existing D1 binding and workers.dev subdomain in `wrangler.jsonc`. A fresh installation can run `npx wrangler d1 create bulletin-watch` and use the returned database ID and its own workers.dev origin. Use the free tiers without enabling billing.

```sh
npx wrangler login
npm run email:connect
```

Enter the deployed Apps Script URL and the same secret at the terminal prompts. These become the Worker secrets `MAILAPP_URL` and `MAILAPP_SECRET`. For a new installation, enable `MAIL_ENABLED` in `wrangler.jsonc` before deploying. To deploy code with the configured sender, run:

```sh
npm test
npm run deploy
```

Deployment checks types, builds static assets, applies remote migrations, then publishes the Worker and its minute trigger. To pause sends, change `MAIL_ENABLED` to `"false"` and run `npm run deploy` again. This also pauses new signups. Existing subscriptions and queued alerts persist, and polling continues. The pilot reserves the last ten available daily recipients for confirmations and retries after quota returns. An ambiguous MailApp result or interrupted dispatch is held without an automatic resend. The Worker clears its payload and records the uncertain outcome for up to 30 days. To see the count without reading subscribers, run the command below. A subscriber can request a new confirmation from the form if their first does not arrive. Free plan limits can delay delivery.

```sh
npx wrangler d1 execute DB --remote --command "SELECT COUNT(*) FROM mail WHERE delivery_uncertain_at IS NOT NULL"
```

For an existing MailApp deployment, update **Deploy → Manage deployments → Edit → New version** after saving the updated `Code.gs`. This keeps the `/exec` URL. The Worker also holds ambiguous outcomes when connected to the earlier relay.

## Privacy and launch review

Priority dates stay in page memory. Email requires double opt-in. Private links support preference changes, unsubscribe and deletion. The [privacy notice](src/pages/sources.astro) covers Cloudflare, Google, AgentMail, retention and the operator inbox. Before public cutover, verify that contact is monitored and the dedicated Google account permits external web apps and MailApp sending. Review consent, notice, sender identification and any required postal address for the launch audience and the classification of the messages. A branded display name accompanies the dedicated Google sender address.

[Apps Script quotas](https://developers.google.com/apps-script/guides/services/quotas) · [MailApp](https://developers.google.com/apps-script/reference/mail/mail-app) · [Workers Free](https://developers.cloudflare.com/workers/platform/pricing/) · [D1 Free](https://developers.cloudflare.com/d1/platform/pricing/) · [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/) · [FTC email guidance](https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business)
