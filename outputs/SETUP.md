# IPO Lens live GMP feed setup

The page uses IPO Guru's IPO API for current IPO quotes and IPOAlerts' GMP Trends endpoint for historical chart points. It does not calculate GMP. When connected, it displays provider-reported data and source timestamps.

## 1. Request an API key

Use IPO Guru's [developer API page](https://www.ipoguru.in/ipo-gmp-details-developer-api) and follow its key request instructions. Their documentation says the free plan allows 300 requests per day and 15 requests per minute. The request asks for your name, app/company name, and intended use.

## 2. Start the website locally

Requirements: Node.js 18 or newer.

Keep the API key on the server. From this folder, run:

```bash
IPO_GURU_API_KEY='your_key_here' IPO_ALERTS_API_KEY='your_ipoalerts_key' npm start
```

Then open [http://localhost:3000](http://localhost:3000).

The server caches the current IPO feed for 6 hours and GMP history for 1 hour. Each quote shows the provider update time when available.

## 3. Deploy

Deploy this Node app to a host that supports Node.js. Add `IPO_GURU_API_KEY` and `IPO_ALERTS_API_KEY` as private environment variables in the host's settings, then start the app with `npm start`. Do not put either key in `index.html`, browser JavaScript, or a public repository.

The page displays provider data only. If the current IPO feed is unavailable, it shows an error instead of example quotes. If GMP history is unavailable, the chart falls back to locally observed quote snapshots. The footer credits both providers.

## Host it on Render (free hobby deployment)

1. Create a GitHub repository named `ipo-lens` (a private repository is fine).
2. Upload the contents of this folder to the repository root: `index.html`, `server.js`, `package.json`, and `render.yaml`. You may also include `SETUP.md` and `.gitignore`. Do not upload an API key.
3. In Render, choose **New → Blueprint**, connect the GitHub repository, and deploy the `ipo-lens` service from `render.yaml`.
4. Render will give the site a public `onrender.com` address. Add the API key before relying on the tracker; without it, the page will show a feed error and no IPO quotes.
5. After you receive an IPO Guru key, open the service's **Environment** settings in Render, add `IPO_GURU_API_KEY` as a secret, save, and redeploy.

Render's free web services are intended for hobby projects and previews and have usage limitations. See [Render's free service details](https://render.com/docs/free). Render supports deploying Node apps from GitHub and gives web services a public `onrender.com` address; see [Node app deployment](https://render.com/docs/deploy-node-express-app) and [environment variables](https://render.com/docs/configure-environment-variables).

## No-card hosting alternative: Cloudflare Workers

Render may ask some accounts for card verification. Cloudflare advertises Workers Free with no credit card required and includes up to 100,000 requests per day. Free-plan limits apply. See [Cloudflare Workers pricing](https://www.cloudflare.com/products/workers/) and [Workers Git deployment docs](https://developers.cloudflare.com/workers/ci-cd/builds/).

This project includes `worker.js` and `wrangler.jsonc` for Cloudflare. The `public/` folder contains the website; the Worker serves `/api/ipos` and keeps the provider key server-side.

1. Upload the contents of this folder to the root of a GitHub repository, including the `public/` folder, `worker.js`, `wrangler.jsonc`, and `package.json`.
2. In Cloudflare, open **Workers & Pages → Create application → GitHub**, connect the repository, and set the Worker name to exactly `ipo-lens` (it must match `wrangler.jsonc`).
3. Set the build command to `npm install` and the deploy command to `npx wrangler deploy`. Leave the root directory blank when the files are at repository root.
4. Deploy. Cloudflare provides a `workers.dev` URL. Add the API key before relying on the tracker; without it, the page will show a feed error and no IPO quotes.
5. In **Workers & Pages → ipo-lens → Settings → Variables and Secrets**, add `IPO_GURU_API_KEY` and `IPO_ALERTS_API_KEY` as **secrets**. The Worker reads them server-side and never sends them to the browser. Current IPO data is cached for 6 hours; GMP history is cached for 1 hour.

IPOAlerts documents `GET /ipos/{identifier}/gmp` as a historical timeseries endpoint and says the endpoint is in free preview. The Worker first looks up the IPO by name in IPOAlerts' IPO list, then uses IPOAlerts' own ID for the trend request. It caches the list for six hours and trend data for one hour. If the API account cannot read the IPO list or the company names differ, the chart falls back to locally observed quotes. The endpoint may require access not enabled on your API account.

Cloudflare's Git integration can build and deploy a Worker on repository pushes. The API key belongs in the Cloudflare secret settings, never in GitHub or browser code.
