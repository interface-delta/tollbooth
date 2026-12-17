# Agent Tollbooth — Cloudflare Worker Starter

Put **Agent Tollbooth** in front of any website on Cloudflare (WordPress, Shopify, Next.js, static sites, blogs) in about two minutes — with **zero Node.js dependencies** and **zero changes to your origin server**.

## What it does at Cloudflare's edge

1. **Stops AI HTML bandwidth drain before it reaches your server:** Named AI HTML fetchers (`Google-Lens`, `Meta-ExternalFetcher`, `Meta-ExternalAgent`, `GPTBot`, `ClaudeBot`, `Bytespider`, etc.) and unnamed scrapers sweeping >15 uncached HTML pages/min receive a tiny `HTTP 402` JSON response pointing them to your official `/.well-known/ard.json` and `/mcp` endpoint. Your origin pays **0 bytes** of HTML bandwidth.
2. **Leaves humans and traditional search untouched:** Normal browsers, `Googlebot`, `Bingbot`, and social link unfurlers pass straight through to your existing site.
3. **Serves clean discovery & a two-tier MCP endpoint directly from the edge:**
   - `/.well-known/ard.json` & `/.well-known/ai-catalog.json`
   - `/.well-known/mcp/server-card.json` & `/mcp/server-card`
   - `/llms.txt`
   - `/mcp` (free store search + direct merchant checkout links; x402-metered or issued-key knowledge reading)
4. **Optional `robots.txt` shield:** Set `TOLLBOOTH_AUGMENT_ROBOTS_TXT = "true"` to automatically prepend AI-scraper `Disallow: /` rules to your existing `/robots.txt`.

## Deploy in 2 minutes

1. Edit `wrangler.toml`:
   - Set `TOLLBOOTH_PUBLIC_ORIGIN`, `TOLLBOOTH_PUBLISHER_NAME`, and `TOLLBOOTH_PAY_TO`.
   - For a live Cloudflare zone, uncomment `routes = [...]` and leave `TOLLBOOTH_UPSTREAM_ORIGIN` unset.
   - To test safely on `*.workers.dev` first, set `TOLLBOOTH_UPSTREAM_ORIGIN = "https://your-existing-site.com"`.
2. Edit `worker.ts` with your products and structured reference guides.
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

Out of the box, Tollbooth tracks per-IP uncached sweep windows, x402 replay nonces, and issued Bearer key quotas inside each Cloudflare Worker isolate (zero extra KV/Durable Object cost). Because isolate memory resets on recycle, redeploy, or env changes, wire custom `verifyPayment` (for x402 receipts) and `consumeAgentKey` (for issued Bearer keys) callbacks backed by Cloudflare KV or a Durable Object whenever you need strict global cross-PoP enforcement.
