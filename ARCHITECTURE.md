# Agent Tollbooth (`@interfacedelta/tollbooth`) — Architecture & Empirical Evaluation (v0.1)

- **Status:** MIT open-source standalone reference implementation (`v0.1.0`)
- **Operator:** InterfaceDelta, Inc. (standalone open-source package, strictly separate from InterfaceDelta's neutral Agent Web Atlas)
- **Date:** 2026-12-17

## 1. Problem Statement: The Death of the Search Bargain

Independent knowledge publishers and specialty merchants (such as Arnaud Bertrand's `MeAndQi.com`: ~5,000 TCM reference pages plus an online herbal store) face a structural squeeze:

1. **Uncompensated live HTML extraction:** AI live fetchers (`Google-Lens`, `Meta-ExternalFetcher`, `meta-externalagent`) download full 150–250 KB HTML pages tens of thousands of times per day to synthesize inline chatbot answers, sending zero referral visits back.
2. **Broken voluntary controls:** Documented "user-triggered fetchers" openly bypass `robots.txt` and frequently ignore conditional caching headers (`ETag` / `If-None-Match`), forcing small publishers to pay the full hosting and egress bill to subsidize their own disintermediation.
3. **The binary trap:** Blocking all bots at the firewall stops the bandwidth bill, but makes the publisher's store and expertise invisible to the growing ecosystem of legitimate AI agents (Claude, Codex, personal shopping/research agents).

## 2. Product Separation Invariant

InterfaceDelta's core product rule (`company.md`) states:

> _Neutral by construction. We sell no gateway and route no traffic, so we gain nothing from favouring one tool._

Accordingly, **Agent Tollbooth is architected as a zero-dependency, self-hosted / edge-deployed standalone product** (analogous to `diffpact` or `TractLine` under InterfaceDelta, Inc.). A merchant deploys Tollbooth on their own Cloudflare Worker, Next.js middleware, or Caddy/Node reverse proxy. InterfaceDelta's public Atlas observes Tollbooth-equipped domains passively from the outside using the exact same rules as any other public service, with zero preferential ranking or bundled placement.

## 3. Three-Plane Architecture

```mermaid
flowchart LR
  Visitor["Incoming HTTP Request"] --> Shield["Plane 1: Edge Scraper Shield"]
  Shield -->|"Human Browser or Classic Googlebot/Bingbot"| Origin["Existing Website / Store Origin (HTML + ETag preserved)"]
  Shield -->|"Named AI Scraper or ETag-Ignoring HTML Sweep"| Gate402["340-byte HTTP 402 + ARD/MCP Link Headers (0 Origin Hits)"]
  Visitor -->|"/.well-known/ard.json, /mcp/server-card, /llms.txt"| Discovery["Plane 2: Auto-Published Agent Discovery"]
  Visitor -->|"POST /mcp (Streamable HTTP JSON-RPC 2.0)"| Mcp["Plane 3: Two-Tier MCP Server"]
  Mcp -->|"Free Tier ($0)"| Commerce["search_store_catalog + create_direct_checkout (Merchant keeps customer & order)"]
  Mcp -->|"Paid Tier (x402 v2 or Issued Agent Key)"| Knowledge["read_knowledge_monograph (Clean 1.8 KB Markdown + Publisher Revenue)"]
```

### Plane 1: Edge HTML Scraper Shield (Named + Behavioral)

- **Pass-through for humans and classic search:** Real browsers, social link previewers (`facebookexternalhit`), and classic blue-link search crawlers (`Googlebot`, `Bingbot`, `DuckDuckBot`, `Applebot`) pass straight through to the origin server with conditional `ETag` / `304 Not Modified` intact.
- **Named scraper interception:** Non-search AI crawlers and live user-triggered HTML fetchers (`Google-Lens`, `Google-Extended`, `GoogleOther`, `meta-externalagent`, `Meta-ExternalFetcher`, `FacebookBot`, `GPTBot`, `ClaudeBot`, `Bytespider`, `CCBot`, `Amazonbot`, `Applebot-Extended`) are intercepted at the edge **before** touching the origin server.
- **Behavioral `ETag`-bypass sweep detector:** If an unnamed or browser-spoofing bot sweeps past `maxUncachedDistinctPagesPerWindow` (default `15` distinct HTML pages per 60 seconds from one IP without sending `If-None-Match` or `If-Modified-Since`), the circuit breaker trips and routes that IP to the `402` machine gate.
- **Compact `402` machine redirect:** Intercepted HTML scrapes receive a ~340-byte `HTTP 402 Payment Required` JSON response carrying an `x402Version: 2` `PAYMENT-REQUIRED` challenge header and `Link: </.well-known/ard.json>; rel="ard", </mcp>; rel="service"`, cutting origin CPU to zero and outbound bandwidth by >99.8%.

### Plane 2: Automatic Machine Discovery

Without requiring custom protocol engineering from the site owner, Tollbooth serves:

- `/.well-known/ard.json` and `/.well-known/ai-catalog.json` (schema-valid ARD manifest)
- `/mcp/server-card` (`application/mcp-server-card+json` pointing to `/mcp`)
- `/llms.txt` (human- and agent-readable summary of free commerce tools vs. metered reference tools)

### Plane 3: Two-Tier Streamable HTTP MCP Server (`/mcp`)

Separates **customer-acquiring commerce** from **subsidized knowledge extraction**:

1. **Free Commerce & Attribution Tools (`$0` per call):**
   - `search_store_catalog`: Structured SKU search (price, stock, ingredients, canonical product URL).
   - `create_direct_checkout`: Mints an attributed checkout session URL directly on the merchant's store (`?utm_source=agent_tollbooth`), preserving merchant brand relationship and margin.
   - `search_knowledge_index`: Free title/topic lookup so an agent can verify an article exists before paying to read it.
2. **Metered Reference Knowledge Tools (`x402Version: 2` or Publisher Agent Key):**
   - `read_knowledge_monograph`: Carries `x-payment-info` (`declared_paid`, `protocols: ['x402']`). Unpaid calls return an `x402Version: 2` `402` challenge (`PAYMENT-REQUIRED` header). Calls presenting a verified `PAYMENT-SIGNATURE` (with replay-protected nonce) or a publisher-issued `Bearer` key receive clean ~1.8 KB structured Markdown (100× lighter than 185 KB HTML) and credit the publisher's meter ledger.

## 4. Honest Day-1 Reality Check

Our local loopback TCP test harness (`examples/meandqi-benchmark/run.mjs`) verifies behavior against a local upstream fixture, while `examples/live-dogfood/run.mjs` tests live end-to-end edge handling. Both what Agent Tollbooth solves immediately and what it cannot solve unilaterally:

- **What works on Day 1:**
  1. Eliminates origin HTML renders and reduces edge-gate response bytes from full HTML pages down to a ~340-byte `402` JSON pointer for `Google-Lens` and Meta scraper traffic immediately, even when bots ignore `robots.txt` and `ETag`.
  2. Preserves 100% of human browsing and classic `Googlebot` blue-link search indexing.
  3. Turns any structured catalog + content site into an ARD- and Official-MCP-Registry-ready MCP server in minutes, ready for Claude, Codex, and MCP/`x402`-capable personal and vertical agents.
- **What does NOT happen automatically on Day 1:**
  - `Google-Lens` and `Meta-ExternalFetcher` do not speak `x402` today. When handed a `402` challenge on HTML, they drop the fetch rather than paying. For a publisher like Arnaud whose complaint is _"I get zero visits from Google AI Mode AND pay for 60,000 full-page downloads a day"_, stopping the unpaid full-page downloads while keeping classic `Googlebot` alive and opening a paid/attributed MCP door for real agent clients is strictly net-positive.
