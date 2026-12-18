# Hosting Paper Plane on Cloudflare

The game is a static site plus two small Cloudflare Pages Functions:

| Path | What it is | Who can reach it |
|---|---|---|
| `/` | the game | everyone |
| `/api/e` | receives anonymous play events | everyone (the game posts here) |
| `/stats` | the stats page | you, behind Cloudflare Access |
| `/api/stats` | the stats data | you; also checks the Access login itself |

Everything runs on the free plan.

## 1. Log in and create the project

```bash
npx wrangler login
```

```bash
npx wrangler pages project create paperplane --production-branch main
```

## 2. Deploy

```bash
npm run deploy
```

This builds `dist/` and uploads it together with `functions/`. The first deploy
prints a `*.pages.dev` address you can try right away.

### Deploy automatically on every merge

`.github/workflows/deploy.yml` runs the tests and deploys to Cloudflare Pages on
every push to `main` (pull requests get the tests only). You can also start it
by hand from the repo's **Actions → Deploy → Run workflow**. It needs two
repository secrets, set once:

1. **Cloudflare → My Profile → API Tokens → Create Token → Custom token**:
   permission **Account → Cloudflare Pages → Edit**, limited to your account.
2. **GitHub → the repo → Settings → Secrets and variables → Actions → New
   repository secret**, twice:
   - `CLOUDFLARE_API_TOKEN`: the token from step 1
   - `CLOUDFLARE_ACCOUNT_ID`: your account ID (right-hand side of the Workers &
     Pages overview page)

Until both are set, the deploy job fails with a message saying so.

## 3. Use your subdomain

**Workers & Pages → paperplane → Custom domains → Set up a domain** →
`paperplane.varunest.com`. If varunest.com's DNS is on Cloudflare, the record and
HTTPS certificate are created for you. If it isn't, add the CNAME record it
shows you at your DNS provider.

## 4. Lock the stats page with Cloudflare Access

1. **Zero Trust → Access → Applications → Add an application → Self-hosted.**
2. Application domain: `paperplane.varunest.com`, path `stats`. Add a second
   destination with the same domain and path `api/stats`.
3. Policy: **Allow**, include **Emails** → your own email address.
4. Save, then copy the application's **Application Audience (AUD) tag** and your
   team domain (`https://<team>.cloudflareaccess.com`, under Zero Trust →
   Settings).
5. Put both in `wrangler.toml` under `[vars]` (`ACCESS_AUD`,
   `ACCESS_TEAM_DOMAIN`) and deploy again. Until they are set, `/api/stats` refuses
   every request.

## 5. Let the stats endpoint read the data

The stats endpoint queries Workers Analytics Engine through Cloudflare's SQL API,
which needs your account ID and an API token.

1. **My Profile → API Tokens → Create Token → Custom token**, permission
   **Account → Account Analytics → Read**, limited to your account.
2. Store both as encrypted secrets (wrangler prompts for the values, so they
   never appear in your shell history):

```bash
npx wrangler pages secret put CF_ACCOUNT_ID
```

```bash
npx wrangler pages secret put CF_API_TOKEN
```

The account ID is on the right-hand side of the Workers & Pages overview page.

## 6. Turn on Cloudflare Web Analytics

**Workers & Pages → paperplane → Metrics → Web Analytics → Enable.** This gives
visits, referrers, countries and page-load speed with no cookies and no code. The
game stats in `/stats` cover what Web Analytics can't see (throws, distances,
endings, completion).

## What the game sends

`src/telemetry/client.js` sends one small event at each of these moments: page
visit, title shown, plane thrown, run ended (distance, and what it hit), letter
delivered, the note's choice (keep flying / fly again), and leaving the tab
(with the game state at that moment). The visit event also carries where the
visit came from: the referring site's domain only (never the full link), or
`direct`, plus the `utm_source` and `utm_campaign` tags if the link has them.
The stats page shows these as "Where visitors come from" and "Campaigns". Each event carries a random id made fresh
on every page load, so visits can't be linked to each other or to a person. There
are no cookies and nothing is stored in the browser for this. The server keeps
the country Cloudflare reports, but never the IP address or user agent.

Nothing is sent from `npm run dev`, localhost, `?start=` test links, or browsers
with Do Not Track or Global Privacy Control turned on.

Analytics Engine keeps data for 3 months, so the stats page offers up to 90 days.

## Local checks

```bash
npm run pages:dev
```

This runs the built site and both functions locally with wrangler (the event
endpoint accepts events, and `/api/stats` answers 403 without an Access login).
To preview the stats layout with made-up numbers, run `npm run dev` and open
`http://localhost:5173/stats.html?demo=1`.
