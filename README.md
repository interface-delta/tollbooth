# `@interfacedelta/tollbooth`

Open-source (**MIT software license**), zero-dependency middleware that sits in front of any website to block unpaid AI HTML scraping while keeping human visitors and traditional search engines working normally. It also gives compliant AI agents a structured MCP endpoint with two tiers: free store/checkout tools for shopping agents, and metered access for reference content.

Published by InterfaceDelta, Inc. as a standalone open-source tool, completely separate from our neutral [Agent Web Atlas](https://interfacedelta.com/atlas). InterfaceDelta runs no hosted proxy and routes none of your traffic.

## Try it live

We run `@interfacedelta/tollbooth` in production on our sister publication, [The Rupture Brief Tech](https://tech.rupturebrief.com/). You can test how it behaves right now with two commands:

```sh
# Human browsers and traditional search crawlers pass straight through (HTTP/2 200)
curl -i -A "Googlebot/2.1" https://tech.rupturebrief.com/

# Non-search AI HTML fetchers are stopped before reaching the origin server (HTTP/2 402)
curl -i -A "Google-Lens" https://tech.rupturebrief.com/
```

## What it does

1. **Stops unpaid HTML scraping before it hits your server:** Intercepts non-search AI fetchers (`Google-Lens`, `Meta-ExternalFetcher`, `meta-externalagent`, `GPTBot`, `ClaudeBot`, `Bytespider`, `CCBot`, and others) as well as unnamed bots that rapidly download uncached HTML pages while ignoring `ETag` headers. Instead of rendering and sending full HTML pages, it returns a small `HTTP 402 Payment Required` JSON response pointing the client to your `/.well-known/ard.json` and `/mcp` endpoints.
2. **Leaves human readers and search engines untouched:** Normal web browsers, social media link previews (`facebookexternalhit`, `Twitterbot`, `Slackbot`), and traditional search crawlers (`Googlebot`, `Bingbot`, `DuckDuckBot`, `Applebot`) pass straight through to your existing website with `ETag` / `304 Not Modified` caching preserved.
3. **Publishes standard agent discovery files and a two-tier MCP server (`/mcp`):**
   - **Free store and checkout tools (`$0`):** `search_store_catalog`, `create_direct_checkout`, and `search_knowledge_index` let shopping agents find products and send buyers directly to your store's checkout page.
   - **Metered reference content (`x402` v2 or issued API keys):** `read_knowledge_monograph` returns compact structured Markdown after verifying an `x402` `PAYMENT-SIGNATURE` receipt (with replay protection) or a publisher-issued `Bearer` key.

## What Tollbooth can and cannot do today

- **`Google-Lens` and `Meta-ExternalFetcher` do not pay `HTTP 402` challenges today.** When they receive a `402` on an HTML page, they drop the request rather than paying. For an independent website paying hosting and bandwidth costs for tens of thousands of automated page downloads that send no readers back, stopping those unpaid HTML downloads while keeping `Googlebot` intact and offering a structured `/mcp` interface for compliant agents is still immediately useful.
- **Payment verification in production:** The included HMAC receipt verifier is only for local testing. For real payments in production, pass a `verifyPayment` callback connected to your `x402` v2 facilitator.

## Install and quick start

```sh
npm install @interfacedelta/tollbooth
```

Or clone the repository and run everything locally with zero dependencies (requires Node `>= 22.6`, no `npm install` needed):

```sh
git clone https://github.com/interface-delta/tollbooth.git
cd tollbooth
npm test
npm run benchmark
npm run example:live
```

### Deploy on Cloudflare Workers (works in front of any website)

`@interfacedelta/tollbooth` uses standard Web APIs only (no Node-specific imports or polyfills). See [`examples/cloudflare-worker/`](./examples/cloudflare-worker/README.md) for a starter `wrangler.toml` and `worker.ts` that attaches directly to any Cloudflare domain (`yourdomain.com/*`) or fronts an external origin server.

### Run as a standalone Node reverse proxy

```sh
./bin/tollbooth.mjs serve --config tollbooth.config.json --upstream http://127.0.0.1:4000 --port 8787 --ip-header x-real-ip
```

## Check your own website (free)

You can inspect any domain's public `robots.txt` crawler rules, W3C `TDMRep` reservations, `ai.txt`, `ETag` caching headers, and declared MCP/ARD endpoints at **https://interfacedelta.com/atlas/publishers**.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the full design and local testing details.

## License

MIT software license © 2026 InterfaceDelta, Inc. See [LICENSE](./LICENSE).
