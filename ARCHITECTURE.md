# Agent Tollbooth (`@interfacedelta/tollbooth`) — Architecture & Design

- **License:** MIT software license (standalone open-source package)
- **Maintainer:** InterfaceDelta, Inc. (independent from InterfaceDelta's neutral Agent Web Atlas)
- **Date:** 2026-12-17

## 1. The Problem

Independent publishers and specialty online stores face a difficult bandwidth and business squeeze:

1. **Unpaid bulk HTML scraping:** Automated AI fetchers (`Google-Lens`, `Meta-ExternalFetcher`, `meta-externalagent`) download full 150–250 KB HTML pages tens of thousands of times per day to generate answers inside AI interfaces, while sending almost no human visitors back.
2. **Ignored voluntary rules:** User-triggered AI fetchers commonly bypass `robots.txt` and ignore conditional caching headers (`ETag` / `If-None-Match`), forcing small site owners to pay the hosting and bandwidth bill for bots that send no readers back.
3. **All-or-nothing blocking has downsides:** Blocking every automated client at the firewall stops the bandwidth drain, but also hides the site's products and content from compliant AI shopping and research agents.

## 2. Why Tollbooth Is Self-Hosted

InterfaceDelta's neutrality policy is simple:

> _Neutral by construction. We sell no gateway and route no traffic, so we gain nothing from favouring one tool._

Because of that rule, **Agent Tollbooth is a zero-dependency package you run on your own infrastructure** — on Cloudflare Workers, Vercel Routing Middleware, Next.js middleware, or a Node reverse proxy in front of your existing server. InterfaceDelta never sees or proxies your traffic, and our public Atlas observes Tollbooth-equipped sites from the outside under the exact same rules as every other public service.

## 3. How It Works

```mermaid
flowchart LR
  Visitor["Incoming HTTP Request"] --> Shield["1. Edge Scraper Shield"]
  Shield -->|"Human Browser or Classic Googlebot/Bingbot"| Origin["Existing Website / Store Origin (HTML + ETag preserved)"]
  Shield -->|"Named AI Scraper or ETag-Ignoring HTML Sweep"| Gate402["Compact HTTP 402 + ARD/MCP Link Headers (0 Origin Hits)"]
  Visitor -->|"/.well-known/ard.json, /mcp/server-card, /llms.txt"| Discovery["2. Automatic Discovery Files"]
  Visitor -->|"POST /mcp (Streamable HTTP JSON-RPC 2.0)"| Mcp["3. Two-Tier MCP Server"]
  Mcp -->|"Free Tier ($0)"| Commerce["search_store_catalog + create_direct_checkout (Merchant keeps customer & order)"]
  Mcp -->|"Paid Tier (x402 v2 or Issued Agent Key)"| Knowledge["read_knowledge_monograph (Compact Markdown + Publisher Revenue)"]
```

### 1. Edge Scraper Shield (Named Bots + Behavioral Detection)

- **Human visitors and search engines pass through:** Real web browsers, social media link previews (`facebookexternalhit`, `Twitterbot`, `Slackbot`), and classic search crawlers (`Googlebot`, `Bingbot`, `DuckDuckBot`, `Applebot`) pass straight through to your origin server with conditional `ETag` / `304 Not Modified` caching intact.
- **Named AI HTML scrapers are stopped at the edge:** Non-search AI crawlers and live HTML fetchers (`Google-Lens`, `Google-Extended`, `GoogleOther`, `meta-externalagent`, `Meta-ExternalFetcher`, `FacebookBot`, `GPTBot`, `ClaudeBot`, `Bytespider`, `CCBot`, `Amazonbot`, `Applebot-Extended`) are intercepted **before** reaching your origin server or database.
- **Behavioral sweep detection:** If an unnamed or browser-impersonating scraper requests more than `maxUncachedHtmlPagesPerWindow` distinct HTML pages from one IP (default `15` within 60 seconds) without sending `If-None-Match` or `If-Modified-Since` caching headers, the shield routes that IP to the `HTTP 402` gate.
- **Compact `HTTP 402` redirect:** Blocked HTML requests receive a small JSON `HTTP 402 Payment Required` response with an `x402Version: 2` `PAYMENT-REQUIRED` header and `Link: </.well-known/ard.json>; rel="ard", </mcp>; rel="service"`, eliminating origin HTML renders and cutting outbound response bytes by more than 99%.

### 2. Automatic Discovery Files

Tollbooth serves standard machine-discovery files automatically:

- `/.well-known/ard.json` and `/.well-known/ai-catalog.json` (schema-valid ARD manifest)
- `/mcp/server-card` and `/.well-known/mcp/server-card.json` (MCP Server Card pointing to `/mcp`)
- `/llms.txt` (plain-text summary of free commerce tools versus metered reference tools)

### 3. Two-Tier Streamable HTTP MCP Server (`/mcp`)

Separates **customer-acquiring shopping tools** from **metered reference content**:

1. **Free Commerce Tools (`$0` per call):**
   - `search_store_catalog`: Structured product search (price, stock, ingredients, canonical product URL).
   - `create_direct_checkout`: Returns an attributed checkout link directly on the merchant's store (`?utm_source=agent_tollbooth`), keeping the customer relationship and margin with the merchant.
   - `search_knowledge_index`: Free title and topic lookup so an agent can confirm an article exists before paying to read it.
2. **Metered Reference Tools (`x402` v2 or Publisher API Key):**
   - `read_knowledge_monograph`: Declares paid access (`x-payment-info`). Unpaid calls receive an `x402Version: 2` `402` challenge (`PAYMENT-REQUIRED` header). Calls presenting a verified `PAYMENT-SIGNATURE` (with replay-protected nonces) or a publisher-issued `Bearer` key receive compact structured Markdown (~1.8 KB instead of 185 KB HTML).

## 4. What Tollbooth Solves Today — and Its Limits

The repository includes two local test scripts: `examples/meandqi-benchmark/run.mjs` tests high-volume scraper interception against a local HTML fixture, and `examples/live-proxy-check/run.mjs` runs the compiled `./bin/tollbooth.mjs` proxy process end-to-end against a real mirrored webpage over TCP.

- **What works immediately:**
  1. Stops origin HTML renders and reduces outbound traffic from full HTML pages to a small `402` JSON response for `Google-Lens`, Meta, and similar scraper traffic, even when bots ignore `robots.txt` and `ETag`.
  2. Keeps human browsing and classic `Googlebot` search indexing working with zero friction.
  3. Gives any catalog and content site standard ARD discovery files and a two-tier `/mcp` endpoint for compliant AI agents.
- **What does not happen automatically yet:**
  - `Google-Lens` and `Meta-ExternalFetcher` do not pay `x402` challenges today — when given a `402` on HTML, they drop the request rather than paying. For an independent site receiving tens of thousands of automated full-page downloads a day with no referral traffic, stopping the unpaid origin load while keeping classic `Googlebot` working and offering a structured `/mcp` path for compliant agents is still immediately worthwhile.
