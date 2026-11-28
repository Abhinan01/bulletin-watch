# Bulletin Watch

A free, independent U.S. immigrant Visa Bulletin lookup. The deployed site uses Astro static assets, a TypeScript Cloudflare Worker, D1 and a dedicated AgentMail project inbox.

[Open Bulletin Watch](https://bulletin-watch.bulletin-watch.workers.dev)

## Local development

Use Node 24 and npm. Run `npm ci`, then `npm run dev`. This builds Astro, applies local D1 migrations and serves the complete site through Wrangler. After editing Astro files, run `npm run build` to refresh the static assets. Run `npm run check` and `npm test` before deploying.

The initial snapshot contains verified November and December 2026 charts. Its timestamp stays fixed until another source check succeeds. Synthetic HTML and delivery fixtures exist only in tests. Local lookup works without mail credentials.

## Bulletin checks

The Worker checks the official index every six hours, verifies the edition title, and validates all four preference charts, their columns and cutoff cells. A failed check leaves the previous snapshot and verification time intact. Cloudflare’s requests to the official index received HTTP 403 during deployment. The site also marks snapshots older than 48 hours and labels past editions as archived.

When automated checks are blocked, open the official index and each linked current or upcoming bulletin in a browser. Save their HTML files and note the time of that check, including the time zone. Import them with the command below, substituting the actual files and setting CHECKED_AT to the time you checked them. Omit the upcoming argument when none is listed. Start locally, then repeat with `--remote` to publish. The importer validates the files and uses the same revision and notification logic as the Worker.

```sh
npm run bulletin:import -- \
  --index /path/to/official-index.html \
  --current /path/to/current-bulletin.html \
  --upcoming /path/to/upcoming-bulletin.html \
  --checked-at "$CHECKED_AT"
```

For an empty database, `npm run bulletin:import -- --bundled` loads the reviewed snapshot with its original timestamp. The `source_check` table records the last automated attempt and outcome. The public API returns only the publication and email-availability flag.

[Official bulletin index](https://travel.state.gov/content/travel/en/legal/visa-law0/visa-bulletin.html) · [USCIS chart selection](https://www.uscis.gov/visabulletininfo)

## Email operations

The public sender name is **Bulletin Watch**. The Worker sends plain-text mail through the verified project inbox using a send-only key. Set or rotate `MAIL_INBOX` and `AGENTMAIL_API_KEY` using `npm run email:connect` in a private terminal. Both values go to Worker secrets. Use the existing owner's AgentMail console account to manage that inbox and its key.

Visitors must confirm an emailed link before delivery starts. Links carry a random token in a URL fragment. The management page removes the fragment and waits for a button press. Pending confirmations expire after 48 hours. Unsubscribing deletes the subscription and its queued messages.

Every new published month generates a message for confirmed subscribers, including unchanged rows. Revisions within a month only notify affected rows. Each alert includes both cutoffs, chart columns, comparison instructions, the official source, and an unsubscribe link. Priority dates stay in page memory. Signup requests reject unexpected fields.

D1 reserves up to 90 send attempts per UTC day. The queue processes up to four messages per invocation and retries after delays. New AgentMail accounts also have lower introductory recipient limits. High volume can delay mail into later days. A lost provider acknowledgment can result in a repeat email on retry.

## Deployment

The project has a Wrangler configuration for Workers Free, a workers.dev origin, static assets, D1 and two Cron Triggers. Use `npm run deploy` for this deployment. It checks the code, builds the static site, applies remote migrations and publishes. Subscribers need no account or payment details. Keep the operator accounts on their free plans.

[Workers Free](https://developers.cloudflare.com/workers/platform/pricing/) · [D1 Free](https://developers.cloudflare.com/d1/platform/pricing/) · [AgentMail Free](https://www.agentmail.to/pricing)

<details><summary>Header illustration</summary>

The built-in ImageGen tool produced the static header image, saved at `public/ellis-island.jpg`. The deployed application serves the JPEG directly.

Image prompt:

> A small editorial spot engraving for an independent print reference journal. Wide horizontal panoramic copperplate etching of historic Ellis Island's main immigration station seen from New York harbor, four distinctive cupola towers, tiny steam ferry at left and subdued ripples of water. Delicate warm white engraved linework on a solid flat black background. The architecture occupies the center of a wide 3:1 composition, all edges fade naturally into empty solid black via broken hatched lines. No writing, borders, flags, signage, seals, labels or gradients. Sophisticated antique book illustration, intricate hand-drafted crosshatching. Entire silhouette visible with air around edges.

</details>
