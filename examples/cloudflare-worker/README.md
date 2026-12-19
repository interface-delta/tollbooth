# Agent Tollbooth — Cloudflare Worker Starter

Put **Agent Tollbooth** in front of any website on Cloudflare (WordPress, Shopify, Next.js, static sites, blogs) in about two minutes — with **zero Node.js dependencies** and **zero changes to your origin server**.

## What it does at Cloudflare's edge

1. **Stops AI HTML bandwidth drain before it reaches your server:** Named AI HTML fetchers (`Google-Lens`, `Meta-ExternalFetcher`, `Meta-ExternalAgent`, `GPTBot`, `ClaudeBot`, `Bytespider`, and others) as well as unnamed scrapers downloading more than 15 uncached HTML pages per minute receive a small `HTTP 402` JSON response pointing them to your `/.well-known/ard.json` and `/mcp` endpoints. Your origin server sends **0 bytes** of HTML.
2. **Leaves human visitors and traditional search untouched:** Normal browsers, `Googlebot`, `Bingbot`, and social media link previews pass straight through to your existing website.
3. **Serves standard discovery files and a two-tier MCP endpoint directly from the edge:**
   - `/.well-known/ard.json` and `/.well-known/ai-catalog.json`
   - `/.well-known/mcp/server-card.json` and `/mcp/server-card`
   - `/llms.txt`
   - `/mcp` (free store search and direct checkout links; `x402`-metered or key-gated reference reading)
4. **Optional `robots.txt` rules:** Set `TOLLBOOTH_AUGMENT_ROBOTS_TXT = "true"` to automatically prepend AI-scraper `Disallow: /` rules to your existing `/robots.txt`.

## Deploy in 2 minutes

1. Edit `wrangler.toml`:
   - Set `TOLLBOOTH_PUBLIC_ORIGIN`, `TOLLBOOTH_PUBLISHER_NAME`, and `TOLLBOOTH_PAY_TO`.
   - For a live Cloudflare domain, uncomment `routes = [...]` and leave `TOLLBOOTH_UPSTREAM_ORIGIN` unset.
   - To test safely on `*.workers.dev` first, set `TOLLBOOTH_UPSTREAM_ORIGIN = "https://your-existing-site.com"`.
2. Edit `worker.ts` with your products and structured reference articles.
3. Test locally or deploy with Wrangler:

```bash
npx wrangler dev
# When ready:
npx wrangler deploy
```

## Verify in 10 seconds

```bash
# 1. AI HTML scraper -> blocked at edge with HTTP 402 (0 origin bytes)
curl -i -A "Mozilla/5.0 (Linux; Android 14) Google-Lens" https://yourdomain.com/

# 2. Classic Googlebot -> passes straight through (X-Tollbooth-Action: pass)
curl -i -A "Mozilla/5.0 (compatible; Googlebot/2.1)" https://yourdomain.com/

# 3. MCP discovery -> served directly from Cloudflare edge
curl -sS https://yourdomain.com/.well-known/mcp/server-card.json
```

## Note on Cloudflare isolate memory

Out of the box, Tollbooth tracks per-IP uncached sweep windows, `x402` replay nonces, and issued `Bearer` key quotas inside each Cloudflare Worker isolate (with no extra KV or Durable Object cost). Because isolate memory resets on recycle, redeploy, or configuration changes, provide custom `verifyPayment` (for `x402` receipts) and `consumeAgentKey` (for issued `Bearer` keys) callbacks backed by Cloudflare KV or a Durable Object whenever you need strict global enforcement across all Cloudflare edge locations.
