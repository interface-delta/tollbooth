const UTF8_ENCODER = new TextEncoder();
const UTF8_DECODER = new TextDecoder();

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> | null {
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
    return null;
  }
  const out = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function encodeBase64Utf8(value: string): string {
  const bytes = UTF8_ENCODER.encode(value);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function decodeBase64Utf8(base64: string): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return UTF8_DECODER.decode(bytes);
}

function utf8ByteLength(value: string): number {
  return UTF8_ENCODER.encode(value).byteLength;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    UTF8_ENCODER.encode(value),
  );
  return bytesToHex(new Uint8Array(digest));
}

async function importHmacKey(secret: string, usage: 'sign' | 'verify') {
  return crypto.subtle.importKey(
    'raw',
    UTF8_ENCODER.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    [usage],
  );
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await importHmacKey(secret, 'sign');
  const sig = await crypto.subtle.sign(
    'HMAC',
    key,
    UTF8_ENCODER.encode(message),
  );
  return bytesToHex(new Uint8Array(sig));
}

async function verifyHmacSha256Hex(
  secret: string,
  message: string,
  signatureHex: string,
): Promise<boolean> {
  const sigBytes = hexToBytes(signatureHex);
  if (!sigBytes || sigBytes.byteLength !== 32) return false;
  const key = await importHmacKey(secret, 'verify');
  return crypto.subtle.verify(
    'HMAC',
    key,
    sigBytes,
    UTF8_ENCODER.encode(message),
  );
}

export const TOLLBOOTH_MCP_PROTOCOL_VERSION = '2025-06-18' as const;
export const TOLLBOOTH_SUPPORTED_MCP_VERSIONS = [
  '2026-07-28',
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
] as const;

export interface StoreProduct {
  readonly sku: string;
  readonly name: string;
  readonly category: string;
  readonly summary: string;
  readonly priceCents: number;
  readonly currency: string;
  readonly inStock: boolean;
  readonly productUrl: string;
}

export interface KnowledgeMonograph {
  readonly id: string;
  readonly path: string;
  readonly title: string;
  readonly category: string;
  readonly summary: string;
  readonly markdownBody: string;
}

export interface X402PricingConfig {
  readonly network: string;
  readonly asset: string;
  readonly payTo: string;
  /** Atomic units per paid monograph call (e.g. "2000" = $0.002 USDC with 6 decimals). */
  readonly amountAtomic: string;
  readonly maxTimeoutSeconds?: number;
  /** Shared secret for built-in deterministic HMAC receipt verification in standalone/test mode. */
  readonly receiptHmacSecret?: string;
}

export interface IssuedAgentKeyConfig {
  readonly token: string;
  readonly label: string;
  readonly quotaCalls: number;
}

export interface PaymentVerificationInput {
  readonly signatureHeader: string;
  readonly resource: string;
  readonly pricing: X402PricingConfig;
}

export interface PaymentVerificationSuccess {
  readonly valid: true;
  readonly payer: string;
  readonly nonce: string;
  readonly amountAtomic: string;
}

export type PaymentVerificationResult =
  | PaymentVerificationSuccess
  | { readonly valid: false; readonly reason: string };

export interface TollboothConfig {
  readonly publicOrigin: string;
  readonly publisherName: string;
  readonly governanceUrl?: string;
  readonly pricing: X402PricingConfig;
  readonly catalog: readonly StoreProduct[];
  readonly monographs: readonly KnowledgeMonograph[];
  readonly issuedKeys?: readonly IssuedAgentKeyConfig[];
  readonly verifyPayment?: (
    input: PaymentVerificationInput,
  ) => Promise<PaymentVerificationResult> | PaymentVerificationResult;
  readonly consumeAgentKey?: (input: {
    readonly token: string;
    readonly resource: string;
  }) =>
    | Promise<{ readonly valid: boolean; readonly remainingQuota?: number }>
    | { readonly valid: boolean; readonly remainingQuota?: number };
  /** Behavioral circuit-breaker: distinct uncached HTML paths per window from one IP before 402 gate trips. */
  readonly maxUncachedHtmlPagesPerWindow?: number;
  readonly behavioralWindowMs?: number;
  readonly maxTrackedIps?: number;
  readonly maxTrackedNonces?: number;
}

export interface TollboothMetrics {
  originForwardedRequests: number;
  namedScraperIntercepts: number;
  behavioralSweepIntercepts: number;
  edgeGateBytesSent: number;
  mcpFreeToolCalls: number;
  mcpPaidChallengesIssued: number;
  mcpPaidMonographsServed: number;
  mcpKeyedMonographsServed: number;
  directCheckoutsCreated: number;
  atomicRevenueEarned: bigint;
}

const NAMED_HTML_SCRAPER_REGEX =
  /(?:^|[^a-z0-9-])(?:google-lens|google-extended|googleother|meta-externalagent|meta-externalfetcher|facebookbot|gptbot|claudebot|bytespider|ccbot|amazonbot|applebot-extended)(?:$|[^a-z0-9-])/i;

/** Classic search indexers and link previewers never trip the behavioral HTML sweep detector. */
const CLASSIC_SEARCH_OR_PREVIEW_REGEX =
  /(?:^|[^a-z0-9-])(?:googlebot|bingbot|duckduckbot|applebot|yandexbot|facebookexternalhit|twitterbot|slackbot)(?:$|[^a-z0-9-])/i;

export function isNamedHtmlScraper(userAgent: string | null): boolean {
  if (!userAgent) return false;
  return NAMED_HTML_SCRAPER_REGEX.test(userAgent);
}

function isClassicSearchOrPreviewBot(userAgent: string | null): boolean {
  if (!userAgent || isNamedHtmlScraper(userAgent)) return false;
  return CLASSIC_SEARCH_OR_PREVIEW_REGEX.test(userAgent);
}

/**
 * Mint a signed x402 payment payload header (`PAYMENT-SIGNATURE`) compatible
 * with the built-in standalone HMAC receipt verifier.
 */
export async function createSignedX402PaymentHeader(input: {
  readonly payer: string;
  readonly resource: string;
  readonly amountAtomic: string;
  readonly payTo: string;
  readonly network: string;
  readonly nonce?: string;
  readonly issuedAtUnix?: number;
  readonly secret: string;
}): Promise<string> {
  const nonce = input.nonce ?? crypto.randomUUID();
  const issuedAtUnix = input.issuedAtUnix ?? Math.floor(Date.now() / 1000);
  const canonical = `${input.payer}|${input.resource}|${input.amountAtomic}|${input.payTo}|${input.network}|${nonce}|${issuedAtUnix}`;
  const mac = await hmacSha256Hex(input.secret, canonical);
  return encodeBase64Utf8(
    JSON.stringify({
      x402Version: 2,
      scheme: 'exact',
      payer: input.payer,
      resource: input.resource,
      amount: input.amountAtomic,
      payTo: input.payTo,
      network: input.network,
      nonce,
      issuedAtUnix,
      signature: mac,
    }),
  );
}

type IpSweepState = {
  resetAt: number;
  uncachedPaths: Set<string>;
  tripped: boolean;
};

export class AgentTollbooth {
  private readonly config: TollboothConfig;
  private readonly origin: string;
  private readonly usedNonces = new Map<string, number>();
  private readonly inFlightNonces = new Set<string>();
  private readonly maxTrackedNonces: number;
  private readonly keyRemaining = new Map<string, number>();
  private readonly ipStates = new Map<string, IpSweepState>();
  private readonly maxUncachedPages: number;
  private readonly windowMs: number;
  private readonly maxTrackedIps: number;

  readonly metrics: TollboothMetrics = {
    originForwardedRequests: 0,
    namedScraperIntercepts: 0,
    behavioralSweepIntercepts: 0,
    edgeGateBytesSent: 0,
    mcpFreeToolCalls: 0,
    mcpPaidChallengesIssued: 0,
    mcpPaidMonographsServed: 0,
    mcpKeyedMonographsServed: 0,
    directCheckoutsCreated: 0,
    atomicRevenueEarned: 0n,
  };

  constructor(config: TollboothConfig) {
    this.config = config;
    this.origin = new URL(config.publicOrigin).origin;
    this.maxUncachedPages = config.maxUncachedHtmlPagesPerWindow ?? 15;
    this.windowMs = config.behavioralWindowMs ?? 60_000;
    this.maxTrackedIps = config.maxTrackedIps ?? 4_096;
    this.maxTrackedNonces = config.maxTrackedNonces ?? 16_384;
    for (const key of config.issuedKeys ?? []) {
      this.keyRemaining.set(key.token, key.quotaCalls);
    }
  }

  /**
   * Primary Web-Standard middleware handler. If it returns a `Response`, serve
   * it directly from the edge; if it returns `null`, forward the request to the
   * publisher's existing HTML/store origin.
   */
  async handleEdge(
    request: Request,
    options: { readonly clientIp?: string; readonly now?: number } = {},
  ): Promise<Response | null> {
    const url = new URL(request.url);
    const { pathname } = url;
    const method = request.method.toUpperCase();

    if (
      (method === 'GET' || method === 'HEAD') &&
      (pathname === '/.well-known/ard.json' ||
        pathname === '/.well-known/ai-catalog.json')
    ) {
      return this.jsonResponse(request, this.buildArdManifest(), {
        contentType: 'application/json; charset=utf-8',
        cacheSeconds: 3600,
      });
    }

    if (
      (method === 'GET' || method === 'HEAD') &&
      (pathname === '/mcp/server-card' ||
        pathname === '/.well-known/mcp/server-card.json')
    ) {
      return this.jsonResponse(request, this.buildServerCard(), {
        contentType: 'application/mcp-server-card+json; charset=utf-8',
        cacheSeconds: 3600,
      });
    }

    if ((method === 'GET' || method === 'HEAD') && pathname === '/llms.txt') {
      return this.textResponse(request, this.buildLlmsTxt(), {
        contentType: 'text/markdown; charset=utf-8',
        cacheSeconds: 3600,
      });
    }

    if (pathname === '/mcp') {
      return this.handleMcp(request);
    }

    // Never block robots.txt, static assets, or real checkout routes.
    if (
      pathname === '/robots.txt' ||
      pathname === '/favicon.ico' ||
      pathname.startsWith('/_next/') ||
      pathname.startsWith('/static/') ||
      pathname.startsWith('/assets/') ||
      pathname.startsWith('/checkout/')
    ) {
      this.metrics.originForwardedRequests += 1;
      return null;
    }

    if (method === 'GET' || method === 'HEAD') {
      const ua = request.headers.get('user-agent');
      if (isNamedHtmlScraper(ua)) {
        this.metrics.namedScraperIntercepts += 1;
        return this.buildHtmlGate402Response(
          request,
          url.pathname,
          'named_scraper',
        );
      }

      const ip = options.clientIp?.trim() ?? '';
      if (
        ip &&
        !isClassicSearchOrPreviewBot(ua) &&
        !request.headers.get('cookie')
      ) {
        const hasConditionalHeader = Boolean(
          request.headers.get('if-none-match') ||
          request.headers.get('if-modified-since'),
        );
        if (
          this.checkBehavioralHtmlSweep(
            ip,
            pathname,
            hasConditionalHeader,
            options.now,
          )
        ) {
          this.metrics.behavioralSweepIntercepts += 1;
          return this.buildHtmlGate402Response(
            request,
            url.pathname,
            'uncached_html_sweep',
          );
        }
      }
    }

    this.metrics.originForwardedRequests += 1;
    return null;
  }

  private checkBehavioralHtmlSweep(
    ip: string,
    pathname: string,
    hasConditionalHeader: boolean,
    now = Date.now(),
  ): boolean {
    let state = this.ipStates.get(ip);
    if (!state || state.resetAt <= now) {
      if (!state && this.ipStates.size >= this.maxTrackedIps) {
        const oldest = this.ipStates.keys().next().value;
        if (oldest !== undefined) this.ipStates.delete(oldest);
      }
      state = {
        resetAt: now + this.windowMs,
        uncachedPaths: new Set(),
        tripped: false,
      };
      this.ipStates.set(ip, state);
    }
    if (state.tripped) return true;
    if (!hasConditionalHeader) {
      state.uncachedPaths.add(pathname);
      if (state.uncachedPaths.size > this.maxUncachedPages) {
        state.tripped = true;
        return true;
      }
    }
    return false;
  }

  private x402ChallengeObject(resource: string) {
    const { pricing } = this.config;
    return {
      x402Version: 2,
      resource,
      accepts: [
        {
          scheme: 'exact',
          network: pricing.network,
          asset: pricing.asset,
          payTo: pricing.payTo,
          amount: pricing.amountAtomic,
          maxTimeoutSeconds: pricing.maxTimeoutSeconds ?? 60,
        },
      ],
    };
  }

  private buildHtmlGate402Response(
    request: Request,
    pathname: string,
    reason: 'named_scraper' | 'uncached_html_sweep',
  ): Response {
    const challenge = this.x402ChallengeObject(`${this.origin}${pathname}`);
    const encodedChallenge = encodeBase64Utf8(JSON.stringify(challenge));
    const bodyText = JSON.stringify({
      error: 'AGENT_INTERFACE_REQUIRED',
      reason,
      message:
        'Bulk HTML extraction is disabled. Use the official MCP server (free store tools, x402-metered reference monographs).',
      mcpEndpoint: `${this.origin}/mcp`,
      ardUrl: `${this.origin}/.well-known/ard.json`,
      x402Version: 2,
      accepts: challenge.accepts,
    });
    const bytes =
      request.method.toUpperCase() === 'HEAD' ? 0 : utf8ByteLength(bodyText);
    this.metrics.edgeGateBytesSent += bytes;
    return new Response(
      request.method.toUpperCase() === 'HEAD' ? null : bodyText,
      {
        status: 402,
        headers: {
          'Cache-Control': 'private, no-store, max-age=0',
          'Content-Type': 'application/json; charset=utf-8',
          Link: `<${this.origin}/.well-known/ard.json>; rel="ard", <${this.origin}/mcp>; rel="service"`,
          'PAYMENT-REQUIRED': encodedChallenge,
          'WWW-Authenticate': `Payment realm="${this.origin}", scheme="x402"`,
          'X-Robots-Tag': 'noindex, nofollow, noarchive',
        },
      },
    );
  }

  buildServerCard() {
    const host = new URL(this.origin).hostname;
    const reversed = host.split('.').reverse().join('.');
    const title = `${this.config.publisherName} MCP`.slice(0, 100);
    const description =
      'Free store catalog & direct checkout tools; x402-metered knowledge monographs.';
    return {
      $schema:
        'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json',
      name: `${reversed}/tollbooth`.slice(0, 200),
      title,
      description,
      version: '0.1.0',
      websiteUrl: this.origin,
      remotes: [
        {
          type: 'streamable-http',
          url: `${this.origin}/mcp`,
          supportedProtocolVersions: ['2025-06-18'],
        },
      ],
    };
  }

  buildArdManifest() {
    const host = new URL(this.origin).hostname;
    return {
      specVersion: '1.0',
      host: {
        displayName: this.config.publisherName,
        documentationUrl: `${this.origin}/llms.txt`,
      },
      ...(this.config.governanceUrl
        ? { governanceUri: this.config.governanceUrl }
        : {}),
      entries: [
        {
          identifier: `urn:air:${host}:mcp:tollbooth`,
          displayName: `${this.config.publisherName} MCP`,
          type: 'application/mcp-server-card+json',
          url: `${this.origin}/mcp/server-card`,
          description:
            'Free product catalog search, free attributed store checkout, free knowledge index, and x402-metered reference monographs.',
          capabilities: [
            'search_store_catalog',
            'create_direct_checkout',
            'search_knowledge_index',
            'read_knowledge_monograph',
          ],
          version: '0.1.0',
          'x-payment-methods': {
            protocols: ['x402'],
            network: this.config.pricing.network,
            settlementBeforeAccess: true,
          },
        },
      ],
    };
  }

  buildLlmsTxt(): string {
    return [
      `# ${this.config.publisherName} — Official Agent Door`,
      '',
      `Bulk HTML scraping by automated AI fetchers returns HTTP 402. Connect directly to \`${this.origin}/mcp\` (Streamable HTTP MCP):`,
      '',
      '- **Free store & checkout tools (`$0`):** `search_store_catalog`, `create_direct_checkout` (direct attributed merchant checkout).',
      '- **Free reference discovery (`$0`):** `search_knowledge_index` (verify topic coverage before paying).',
      `- **Metered knowledge monographs (\`x402\` v2 on \`${this.config.pricing.network}\` or issued Bearer key):** \`read_knowledge_monograph\`.`,
      '',
      `- ARD manifest: ${this.origin}/.well-known/ard.json`,
      `- MCP Server Card: ${this.origin}/mcp/server-card`,
      '',
    ].join('\n');
  }

  private mcpToolDefinitions() {
    const { pricing } = this.config;
    return [
      {
        name: 'search_store_catalog',
        description:
          'Search the official store product catalog by keyword or symptom. Free to call ($0).',
        inputSchema: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              description:
                'Search term (for example migraine, ginseng, sleep).',
            },
          },
          required: ['query'],
          additionalProperties: false,
        },
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
        'x-payment-info': {
          pricingMode: 'free',
          protocols: [],
        },
      },
      {
        name: 'create_direct_checkout',
        description:
          'Create an attributed direct checkout link on the merchant store for one or more SKUs. Free to call ($0).',
        inputSchema: {
          type: 'object',
          properties: {
            items: {
              type: 'array',
              minItems: 1,
              maxItems: 20,
              items: {
                type: 'object',
                properties: {
                  sku: { type: 'string' },
                  quantity: { type: 'integer', minimum: 1, maximum: 99 },
                },
                required: ['sku', 'quantity'],
                additionalProperties: false,
              },
            },
          },
          required: ['items'],
          additionalProperties: false,
        },
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
        },
        'x-payment-info': {
          pricingMode: 'free',
          protocols: [],
        },
      },
      {
        name: 'search_knowledge_index',
        description:
          'Search monograph titles and summaries in the knowledge base before reading a full paid monograph. Free to call ($0).',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string' },
          },
          required: ['query'],
          additionalProperties: false,
        },
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
        'x-payment-info': {
          pricingMode: 'free',
          protocols: [],
        },
      },
      {
        name: 'read_knowledge_monograph',
        description: `Read the full authoritative Markdown monograph by id. Requires x402 payment (${pricing.amountAtomic} atomic units of ${pricing.asset} on ${pricing.network}) or an issued Bearer agent key.`,
        inputSchema: {
          type: 'object',
          properties: {
            id: {
              type: 'string',
              description: 'Monograph identifier from search_knowledge_index.',
            },
          },
          required: ['id'],
          additionalProperties: false,
        },
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
        'x-payment-info': {
          pricingMode: 'fixed',
          protocols: ['x402'],
          network: pricing.network,
          asset: pricing.asset,
          payTo: pricing.payTo,
          amount: pricing.amountAtomic,
        },
      },
    ];
  }

  private async handleMcp(request: Request): Promise<Response> {
    if (request.method.toUpperCase() === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'POST, OPTIONS',
          'Access-Control-Allow-Headers':
            'Content-Type, Authorization, PAYMENT-SIGNATURE, MCP-Protocol-Version',
          'Access-Control-Expose-Headers':
            'PAYMENT-REQUIRED, PAYMENT-RESPONSE, WWW-Authenticate',
        },
      });
    }
    if (request.method.toUpperCase() !== 'POST') {
      return new Response(
        JSON.stringify({ error: 'Use HTTP POST for Streamable HTTP MCP.' }),
        {
          status: 405,
          headers: {
            Allow: 'POST, OPTIONS',
            'Content-Type': 'application/json; charset=utf-8',
          },
        },
      );
    }

    let rpc: {
      jsonrpc?: string;
      id?: string | number | null;
      method?: string;
      params?: Record<string, unknown>;
    };
    try {
      const raw = await request.text();
      if (raw.length > 64 * 1024) {
        return Response.json(
          {
            jsonrpc: '2.0',
            id: null,
            error: { code: -32600, message: 'Payload exceeds 64 KiB.' },
          },
          { status: 413 },
        );
      }
      rpc = JSON.parse(raw) as typeof rpc;
    } catch {
      return Response.json(
        {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error.' },
        },
        { status: 400 },
      );
    }

    if (!rpc || rpc.jsonrpc !== '2.0' || typeof rpc.method !== 'string') {
      return Response.json(
        {
          jsonrpc: '2.0',
          id: rpc?.id ?? null,
          error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request.' },
        },
        { status: 400 },
      );
    }

    if (rpc.method === 'notifications/initialized') {
      return new Response(null, { status: 202 });
    }

    const id = rpc.id ?? null;

    if (rpc.method === 'initialize') {
      const requestedVersion =
        typeof rpc.params?.protocolVersion === 'string'
          ? rpc.params.protocolVersion
          : TOLLBOOTH_MCP_PROTOCOL_VERSION;
      const negotiated = (
        TOLLBOOTH_SUPPORTED_MCP_VERSIONS as readonly string[]
      ).includes(requestedVersion)
        ? requestedVersion
        : TOLLBOOTH_MCP_PROTOCOL_VERSION;
      return Response.json({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: negotiated,
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: {
            name: `${this.config.publisherName} Agent Tollbooth`,
            version: '0.1.0',
          },
          instructions: `Free catalog & direct checkout tools require no payment. read_knowledge_monograph requires x402 payment or a Bearer agent key.`,
        },
      });
    }

    if (rpc.method === 'ping') {
      return Response.json({ jsonrpc: '2.0', id, result: {} });
    }

    if (rpc.method === 'tools/list') {
      return Response.json({
        jsonrpc: '2.0',
        id,
        result: {
          tools: this.mcpToolDefinitions(),
        },
      });
    }

    if (rpc.method === 'tools/call') {
      const toolName =
        typeof rpc.params?.name === 'string' ? rpc.params.name : '';
      const args =
        rpc.params?.arguments &&
        typeof rpc.params.arguments === 'object' &&
        !Array.isArray(rpc.params.arguments)
          ? (rpc.params.arguments as Record<string, unknown>)
          : {};
      return this.executeToolCall(request, id, toolName, args);
    }

    return Response.json({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${rpc.method}` },
    });
  }

  private async executeToolCall(
    request: Request,
    id: string | number | null,
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<Response> {
    if (toolName === 'search_store_catalog') {
      this.metrics.mcpFreeToolCalls += 1;
      const query = String(args.query ?? '')
        .trim()
        .toLowerCase();
      const matches = this.config.catalog.filter((item) => {
        if (!query) return true;
        const haystack =
          `${item.sku} ${item.name} ${item.category} ${item.summary}`.toLowerCase();
        return query.split(/\s+/).some((term) => haystack.includes(term));
      });
      return Response.json({
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                count: matches.length,
                products: matches,
              }),
            },
          ],
          structuredContent: { count: matches.length, products: matches },
        },
      });
    }

    if (toolName === 'create_direct_checkout') {
      this.metrics.mcpFreeToolCalls += 1;
      const rawItems = Array.isArray(args.items) ? args.items : [];
      if (!rawItems.length) {
        return Response.json({
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: 'items must be a non-empty array.' },
        });
      }
      const lineItems: {
        sku: string;
        name: string;
        quantity: number;
        unitPriceCents: number;
        lineTotalCents: number;
      }[] = [];
      let subtotalCents = 0;
      let currency = 'USD';
      for (const entry of rawItems) {
        const sku = String((entry as { sku?: unknown })?.sku ?? '');
        const quantity = Number(
          (entry as { quantity?: unknown })?.quantity ?? 0,
        );
        const product = this.config.catalog.find((p) => p.sku === sku);
        if (!product || !Number.isInteger(quantity) || quantity < 1) {
          return Response.json({
            jsonrpc: '2.0',
            id,
            error: {
              code: -32602,
              message: `Unknown SKU or invalid quantity: ${sku}`,
            },
          });
        }
        currency = product.currency;
        const lineTotalCents = product.priceCents * quantity;
        subtotalCents += lineTotalCents;
        lineItems.push({
          sku: product.sku,
          name: product.name,
          quantity,
          unitPriceCents: product.priceCents,
          lineTotalCents,
        });
      }
      this.metrics.directCheckoutsCreated += 1;
      const sessionId = `chk_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
      const checkoutUrl = `${this.origin}/checkout/${sessionId}?utm_source=agent_tollbooth&utm_medium=mcp`;
      const payload = {
        sessionId,
        merchant: this.config.publisherName,
        directMerchantCheckoutUrl: checkoutUrl,
        currency,
        subtotalCents,
        lineItems,
      };
      return Response.json({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(payload) }],
          structuredContent: payload,
        },
      });
    }

    if (toolName === 'search_knowledge_index') {
      this.metrics.mcpFreeToolCalls += 1;
      const query = String(args.query ?? '')
        .trim()
        .toLowerCase();
      const hits = this.config.monographs
        .filter((m) => {
          if (!query) return true;
          const haystack =
            `${m.id} ${m.title} ${m.category} ${m.summary}`.toLowerCase();
          return query.split(/\s+/).some((term) => haystack.includes(term));
        })
        .map((m) => ({
          id: m.id,
          title: m.title,
          category: m.category,
          summary: m.summary,
          requiresPayment: {
            protocol: 'x402',
            network: this.config.pricing.network,
            asset: this.config.pricing.asset,
            amountAtomic: this.config.pricing.amountAtomic,
          },
        }));
      return Response.json({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify({ hits }) }],
          structuredContent: { hits },
        },
      });
    }

    if (toolName === 'read_knowledge_monograph') {
      const monographId = String(args.id ?? '').trim();
      const monograph = this.config.monographs.find(
        (m) => m.id === monographId,
      );
      if (!monograph) {
        return Response.json({
          jsonrpc: '2.0',
          id,
          error: {
            code: -32602,
            message: `Unknown monograph id: ${monographId}`,
          },
        });
      }

      const resource = `${this.origin}/mcp#read_knowledge_monograph:${monograph.id}`;

      // 1. Check issued publisher Bearer key first.
      const authHeader = request.headers.get('authorization');
      if (authHeader?.toLowerCase().startsWith('bearer ')) {
        const bearerToken = authHeader.slice(7).trim();
        if (this.config.consumeAgentKey) {
          const keyResult = await this.config.consumeAgentKey({
            token: bearerToken,
            resource,
          });
          if (keyResult.valid) {
            this.metrics.mcpKeyedMonographsServed += 1;
            return this.monographSuccessResponse(id, monograph, {
              settlement: 'agent_key',
              ...(keyResult.remainingQuota !== undefined
                ? { remainingQuota: keyResult.remainingQuota }
                : {}),
            });
          }
        } else {
          const remaining = this.keyRemaining.get(bearerToken);
          if (remaining !== undefined && remaining > 0) {
            this.keyRemaining.set(bearerToken, remaining - 1);
            this.metrics.mcpKeyedMonographsServed += 1;
            return this.monographSuccessResponse(id, monograph, {
              settlement: 'agent_key',
              remainingQuota: remaining - 1,
            });
          }
        }
      }

      // 2. Check x402 PAYMENT-SIGNATURE header.
      const paymentSig =
        request.headers.get('payment-signature') ??
        request.headers.get('x-payment');
      if (paymentSig) {
        const verification = await this.verifyX402Signature(
          paymentSig,
          resource,
        );
        if (verification.valid) {
          this.metrics.mcpPaidMonographsServed += 1;
          this.metrics.atomicRevenueEarned += BigInt(verification.amountAtomic);
          const receipt = encodeBase64Utf8(
            JSON.stringify({
              x402Version: 2,
              settled: true,
              payer: verification.payer,
              nonce: verification.nonce,
              amount: verification.amountAtomic,
              network: this.config.pricing.network,
            }),
          );
          return this.monographSuccessResponse(
            id,
            monograph,
            {
              settlement: 'x402',
              payer: verification.payer,
              amountAtomic: verification.amountAtomic,
            },
            { 'PAYMENT-RESPONSE': receipt },
          );
        }
      }

      // 3. Issue HTTP 402 x402Version 2 challenge.
      this.metrics.mcpPaidChallengesIssued += 1;
      const challenge = this.x402ChallengeObject(resource);
      const encodedChallenge = encodeBase64Utf8(JSON.stringify(challenge));
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id,
          error: {
            code: 402,
            message:
              'Payment required via x402 PAYMENT-SIGNATURE header or issued Bearer agent key.',
            data: challenge,
          },
        }),
        {
          status: 402,
          headers: {
            'Cache-Control': 'private, no-store, max-age=0',
            'Content-Type': 'application/json; charset=utf-8',
            'PAYMENT-REQUIRED': encodedChallenge,
            'WWW-Authenticate': `Payment realm="${this.origin}", scheme="x402"`,
          },
        },
      );
    }

    return Response.json({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Unknown tool: ${toolName}` },
    });
  }

  private monographSuccessResponse(
    id: string | number | null,
    monograph: KnowledgeMonograph,
    settlementMeta: Record<string, unknown>,
    extraHeaders: Record<string, string> = {},
  ): Response {
    const markdown = `# ${monograph.title}\n\n_Category: ${monograph.category} · Source: ${this.config.publisherName}_\n\n${monograph.markdownBody}\n`;
    return new Response(
      JSON.stringify({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: markdown }],
          structuredContent: {
            id: monograph.id,
            title: monograph.title,
            category: monograph.category,
            markdown,
            settlement: settlementMeta,
          },
        },
      }),
      {
        status: 200,
        headers: {
          'Cache-Control': 'private, no-store, max-age=0',
          'Content-Type': 'application/json; charset=utf-8',
          ...extraHeaders,
        },
      },
    );
  }

  private async verifyX402Signature(
    signatureHeader: string,
    resource: string,
  ): Promise<PaymentVerificationResult> {
    if (this.config.verifyPayment) {
      return this.config.verifyPayment({
        signatureHeader,
        resource,
        pricing: this.config.pricing,
      });
    }

    const secret = this.config.pricing.receiptHmacSecret;
    if (!secret) {
      return { valid: false, reason: 'NO_VERIFIER_CONFIGURED' };
    }

    let decoded: Record<string, unknown>;
    try {
      decoded = JSON.parse(decodeBase64Utf8(signatureHeader)) as Record<
        string,
        unknown
      >;
    } catch {
      return { valid: false, reason: 'MALFORMED_PAYMENT_HEADER' };
    }

    const payer = typeof decoded.payer === 'string' ? decoded.payer : '';
    const signedResource =
      typeof decoded.resource === 'string' ? decoded.resource : '';
    const amount = typeof decoded.amount === 'string' ? decoded.amount : '';
    const payTo = typeof decoded.payTo === 'string' ? decoded.payTo : '';
    const network = typeof decoded.network === 'string' ? decoded.network : '';
    const nonce = typeof decoded.nonce === 'string' ? decoded.nonce : '';
    const issuedAtUnix =
      typeof decoded.issuedAtUnix === 'number' ? decoded.issuedAtUnix : 0;
    const signature =
      typeof decoded.signature === 'string' ? decoded.signature : '';

    if (
      !payer ||
      !nonce ||
      !signature ||
      signedResource !== resource ||
      payTo !== this.config.pricing.payTo ||
      network !== this.config.pricing.network
    ) {
      return { valid: false, reason: 'CLAIM_MISMATCH' };
    }

    try {
      if (BigInt(amount) < BigInt(this.config.pricing.amountAtomic)) {
        return { valid: false, reason: 'INSUFFICIENT_AMOUNT' };
      }
    } catch {
      return { valid: false, reason: 'INVALID_AMOUNT' };
    }

    const maxSkewSec = (this.config.pricing.maxTimeoutSeconds ?? 60) + 300;
    const nowUnix = Math.floor(Date.now() / 1000);
    if (
      !Number.isFinite(issuedAtUnix) ||
      Math.abs(nowUnix - issuedAtUnix) > maxSkewSec
    ) {
      return { valid: false, reason: 'EXPIRED_OR_FUTURE_TIMESTAMP' };
    }

    const existingExpiry = this.usedNonces.get(nonce);
    if (
      (existingExpiry !== undefined && existingExpiry > nowUnix) ||
      this.inFlightNonces.has(nonce)
    ) {
      return { valid: false, reason: 'REPLAYED_NONCE' };
    }
    if (existingExpiry !== undefined) {
      this.usedNonces.delete(nonce);
    }

    // Reserve nonce synchronously across the async Web Crypto verification
    // boundary so concurrent requests with the same receipt cannot race.
    this.inFlightNonces.add(nonce);
    let signatureValid: boolean;
    try {
      const canonical = `${payer}|${signedResource}|${amount}|${payTo}|${network}|${nonce}|${issuedAtUnix}`;
      signatureValid = await verifyHmacSha256Hex(secret, canonical, signature);
    } finally {
      this.inFlightNonces.delete(nonce);
    }
    if (!signatureValid) {
      return { valid: false, reason: 'BAD_SIGNATURE' };
    }

    // Re-check after await in case another path settled this nonce.
    const postAwaitExpiry = this.usedNonces.get(nonce);
    if (postAwaitExpiry !== undefined && postAwaitExpiry > nowUnix) {
      return { valid: false, reason: 'REPLAYED_NONCE' };
    }

    if (this.usedNonces.size >= this.maxTrackedNonces) {
      for (const [trackedNonce, expiresAt] of this.usedNonces) {
        if (expiresAt <= nowUnix) this.usedNonces.delete(trackedNonce);
      }
      if (this.usedNonces.size >= this.maxTrackedNonces) {
        return { valid: false, reason: 'NONCE_CACHE_SATURATED' };
      }
    }
    // Retain nonces past the maximum accepted timestamp freshness window
    // (issuedAtUnix + maxSkewSec) so no valid signature can ever be replayed.
    this.usedNonces.set(
      nonce,
      Math.max(nowUnix, issuedAtUnix) + maxSkewSec + 1,
    );
    return {
      valid: true,
      payer,
      nonce,
      amountAtomic: amount,
    };
  }

  private jsonResponse(
    request: Request,
    payload: unknown,
    options: { contentType: string; cacheSeconds: number },
  ): Promise<Response> {
    const body = JSON.stringify(payload, null, 2);
    return this.textResponse(request, body, options);
  }

  private async textResponse(
    request: Request,
    body: string,
    options: { contentType: string; cacheSeconds: number },
  ): Promise<Response> {
    const etag = `"sha256-${await sha256Hex(body)}"`;
    const headers = new Headers({
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': `public, max-age=${options.cacheSeconds}`,
      'Content-Type': options.contentType,
      ETag: etag,
      'X-Content-Type-Options': 'nosniff',
    });
    if (
      request.headers
        .get('if-none-match')
        ?.split(',')
        .map((s) => s.trim())
        .includes(etag)
    ) {
      return new Response(null, { status: 304, headers });
    }
    return new Response(request.method.toUpperCase() === 'HEAD' ? null : body, {
      status: 200,
      headers,
    });
  }
}
