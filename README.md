# `@interfacedelta/tollbooth`

Zero-dependency, open-source (**MIT software license**) standalone **Edge HTML Scraper Shield** and **Two-Tier Streamable HTTP MCP Server** (free commerce/checkout attribution + `x402`-metered reference knowledge) for independent publishers and online stores.

Built by InterfaceDelta, Inc. as a standalone open-source reference completely independent from the neutral [Agent Web Atlas](https://interfacedelta.com/atlas) (InterfaceDelta sells no hosted gateway and routes no customer traffic).

## Try it live in production right now

We dogfood `@interfacedelta/tollbooth` live on our sister publication ([The Rupture Brief Tech](https://tech.rupturebrief.com/)) on Vercel Routing Middleware. You can verify the exact edge behavior yourself in two commands:

```sh
# Human browsers & classic search crawlers pass straight through (HTTP/2 200)
curl -i -A "Googlebot/2.1" https://tech.rupturebrief.com/

# Non-search AI HTML fetchers hit HTTP/2 402 at the edge before touching the origin
curl -i -A "Google-Lens" https://tech.rupturebrief.com/
```

## What it does

1. **Stops uncompensated live HTML scraping on Day 1:** Intercepts non-search AI HTML fetchers (`Google-Lens`, `Meta-ExternalFetcher`, `meta-externalagent`, `GPTBot`, `ClaudeBot`, `Bytespider`, `CCBot`, etc.) and behavioral `ETag`-bypass HTML sweeps at the edge before touching your origin server—returning a compact `HTTP 402 Payment Required` JSON pointer (`x402Version: 2` + `Link: </.well-known/ard.json>; rel="ard"`).
2. **Preserves human traffic and classic search SEO:** Real browsers, social link previewers (`facebookexternalhit`, `Twitterbot`, `Slackbot`), and classic blue-link crawlers (`Googlebot`, `Bingbot`, `DuckDuckBot`, `Applebot`) pass straight through to your origin with `ETag` / `304 Not Modified` intact.
3. **Exposes an official ARD + MCP Server Card + Streamable HTTP MCP endpoint (`/mcp`):**
   - **Free Store & Direct Checkout Tier (`$0`):** `search_store_catalog`, `create_direct_checkout`, and `search_knowledge_index` so shopping agents send orders directly to your checkout URL.
   - **Metered Reference Knowledge Tier (`x402` v2 or Issued `Bearer` Key):** `read_knowledge_monograph` serves clean structured Markdown upon verified `PAYMENT-SIGNATURE` receipt (with fail-closed replay-protected nonces) or partner key.

## Honest Day-1 Reality Check

- `Google-Lens` and `Meta-ExternalFetcher` do **not** pay `x402` challenges today — when handed a `402` on HTML, they drop the fetch rather than paying. For an independent publisher paying egress for tens of thousands of zero-click fetches per day, dropping unpaid origin HTML renders while preserving classic `Googlebot` and opening an attributed MCP front door for legitimate agent clients is still strictly net-positive.
- In production, supply a `verifyPayment` callback wired to your own `x402 v2` facilitator rather than using the local test HMAC verifier.

## Install & Quick start

```sh
npm install @interfacedelta/tollbooth
```

Or run straight from a fresh clone (Node `>= 22.6`, zero `npm install` required):

```sh
git clone https://github.com/interface-delta/tollbooth.git
cd tollbooth
npm test
npm run benchmark
npm run dogfood
```

### Run on Cloudflare Workers (recommended for any website)

`@interfacedelta/tollbooth` runs on pure Web Standards (zero `node:*` imports, zero polyfills required). See [`examples/cloudflare-worker/`](./examples/cloudflare-worker/README.md) for a ready-to-deploy `wrangler.toml` + `worker.ts` starter that attaches directly to any Cloudflare zone route (`yourdomain.com/*`) or fronts an external origin.

### Run as a Node reverse-proxy sidecar

```sh
./bin/tollbooth.mjs serve --config tollbooth.config.json --upstream http://127.0.0.1:4000 --port 8787 --ip-header x-real-ip
```

## Check your own domain live (free)

Inspect your site's public `robots.txt` crawler rules, W3C `TDMRep`, `ai.txt`, `ETag` caching headers, and declared MCP/ARD entry points live at **https://interfacedelta.com/atlas/publishers**.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the three-plane design and local test harness notes.

## License

MIT software license © 2026 InterfaceDelta, Inc. See [LICENSE](./LICENSE).
