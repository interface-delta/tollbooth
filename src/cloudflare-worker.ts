import {
  AgentTollbooth,
  type IssuedAgentKeyConfig,
  type KnowledgeMonograph,
  type StoreProduct,
  type TollboothConfig,
} from './index.ts';

export const DEFAULT_WORKER_MAX_MCP_BODY_BYTES = 64 * 1024;
export const DEFAULT_WORKER_MAX_ROBOTS_BYTES = 64 * 1024;

const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

const AI_SCRAPER_ROBOTS_BLOCK = [
  '# Managed by Agent Tollbooth (https://interfacedelta.com)',
  '# Bulk HTML extraction is disallowed; use /.well-known/ard.json or /mcp instead.',
  'User-agent: Google-Lens',
  'User-agent: Google-Extended',
  'User-agent: GoogleOther',
  'User-agent: Meta-ExternalAgent',
  'User-agent: Meta-ExternalFetcher',
  'User-agent: FacebookBot',
  'User-agent: GPTBot',
  'User-agent: ClaudeBot',
  'User-agent: Bytespider',
  'User-agent: CCBot',
  'User-agent: Amazonbot',
  'User-agent: Applebot-Extended',
  'Disallow: /',
  '',
].join('\n');

export interface CloudflareExecutionContextLike {
  waitUntil?(promise: Promise<unknown>): void;
  passThroughOnException?(): void;
}

export interface CloudflareWorkerHandler<Env = Record<string, unknown>> {
  fetch(
    request: Request,
    env?: Env,
    ctx?: CloudflareExecutionContextLike,
  ): Promise<Response>;
}

export interface CloudflareTollboothOptions {
  readonly tollbooth: AgentTollbooth;
  /**
   * Optional explicit upstream origin (e.g. `https://origin.example.com`).
   * - Omit when deploying directly on a Cloudflare Zone route (`example.com/*`):
   *   allowed requests pass straight through to your zone origin via `fetch(request)`.
   * - Set when deploying on `*.workers.dev` or fronting a separate origin host.
   */
  readonly upstreamOrigin?: string;
  /**
   * Header name carrying the real client IP. Defaults to Cloudflare's trusted
   * `cf-connecting-ip` header. Avoid trusting `x-forwarded-for` directly.
   */
  readonly clientIpHeader?: string;
  /** Maximum accepted request body size for `/mcp` POST calls. Default: 64 KiB. */
  readonly maxMcpBodyBytes?: number;
  /** Maximum upstream `/robots.txt` body size buffered when `augmentRobotsTxt` is enabled. Default: 64 KiB. */
  readonly maxRobotsBodyBytes?: number;
  /**
   * When true, prepends AI HTML-scraper `Disallow: /` rules to `GET /robots.txt`
   * while preserving any existing public upstream `robots.txt` directives.
   */
  readonly augmentRobotsTxt?: boolean;
  /**
   * Optional custom `fetch` implementation (useful for unit tests or service bindings).
   */
  readonly fetcher?: typeof fetch;
  /**
   * Optional clock override for deterministic tests.
   */
  readonly now?: () => number;
}

export interface CloudflareTollboothEnv {
  readonly TOLLBOOTH_PUBLIC_ORIGIN?: string;
  readonly TOLLBOOTH_PUBLISHER_NAME?: string;
  readonly TOLLBOOTH_GOVERNANCE_URL?: string;
  readonly TOLLBOOTH_UPSTREAM_ORIGIN?: string;
  readonly TOLLBOOTH_PAY_TO?: string;
  readonly TOLLBOOTH_NETWORK?: string;
  readonly TOLLBOOTH_ASSET?: string;
  readonly TOLLBOOTH_AMOUNT_ATOMIC?: string;
  readonly TOLLBOOTH_MAX_TIMEOUT_SECONDS?: string;
  readonly TOLLBOOTH_RECEIPT_HMAC_SECRET?: string;
  readonly TOLLBOOTH_MAX_UNCACHED_HTML_PAGES?: string;
  readonly TOLLBOOTH_BEHAVIORAL_WINDOW_MS?: string;
  readonly TOLLBOOTH_AUGMENT_ROBOTS_TXT?: string;
  readonly TOLLBOOTH_ISSUED_KEYS_JSON?: string;
}

export interface CloudflareTollboothContent {
  readonly catalog: readonly StoreProduct[];
  readonly monographs: readonly KnowledgeMonograph[];
  readonly verifyPayment?: TollboothConfig['verifyPayment'];
  readonly consumeAgentKey?: TollboothConfig['consumeAgentKey'];
  readonly fetcher?: typeof fetch;
  readonly clientIpHeader?: string;
  readonly maxMcpBodyBytes?: number;
  readonly maxRobotsBodyBytes?: number;
}

class PayloadTooLargeError extends Error {}

const UTF8_DECODER = new TextDecoder();

/**
 * Strictly validates that an incoming request URL can be safely rewritten onto
 * an explicit `upstreamOrigin` without open-redirect or path-confusion tricks.
 */
export function buildSafeUpstreamUrl(
  requestUrl: string,
  upstreamOrigin: string,
): URL | null {
  if (/[\r\n\0\\]/.test(requestUrl)) {
    return null;
  }
  try {
    const incoming = new URL(requestUrl);
    if (incoming.protocol !== 'http:' && incoming.protocol !== 'https:') {
      return null;
    }
    const rawPathAndQuery = `${incoming.pathname}${incoming.search}`;
    if (!rawPathAndQuery.startsWith('/') || rawPathAndQuery.startsWith('//')) {
      return null;
    }
    const base = new URL(upstreamOrigin);
    if (base.protocol !== 'http:' && base.protocol !== 'https:') {
      return null;
    }
    const rewritten = new URL(rawPathAndQuery, base.origin);
    if (rewritten.origin !== base.origin) {
      return null;
    }
    const target = new URL(base.origin);
    target.pathname = rewritten.pathname;
    target.search = rewritten.search;
    return target;
  } catch {
    return null;
  }
}

async function readBoundedStream(
  headers: Headers,
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const contentLength = headers.get('content-length');
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new PayloadTooLargeError('Body exceeds limit.');
    }
  }
  if (!body) {
    return new Uint8Array(new ArrayBuffer(0));
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new PayloadTooLargeError('Body exceeds limit.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

function stripHopByHopHeaders(
  source: Headers,
  options: { readonly stripHost?: boolean; readonly preserveUpgrade?: boolean } = {},
): Headers {
  const nominated = new Set<string>();
  const connectionVal = source.get('connection');
  if (connectionVal) {
    for (const part of connectionVal.split(',')) {
      const name = part.trim().toLowerCase();
      if (name) nominated.add(name);
    }
  }
  const clean = new Headers();
  source.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (options.stripHost && lower === 'host') return;
    if (options.preserveUpgrade && (lower === 'upgrade' || lower === 'connection')) {
      clean.set(key, value);
      return;
    }
    if (HOP_BY_HOP_HEADERS.has(lower) || nominated.has(lower)) return;
    clean.set(key, value);
  });
  return clean;
}

function isWebSocketUpgradeResponse(response: Response): boolean {
  return (
    response.status === 101 ||
    Boolean((response as unknown as { webSocket?: unknown }).webSocket)
  );
}

function withTollboothActionHeader(
  response: Response,
  action: 'intercept' | 'mcp' | 'discovery' | 'robots' | 'pass',
): Response {
  // Never rebuild Cloudflare Workers 101 / WebSocket upgrade responses, because
  // `new Response(...)` drops the attached `webSocket` property.
  if (isWebSocketUpgradeResponse(response)) {
    return response;
  }
  const headers = stripHopByHopHeaders(response.headers);
  headers.set('X-Tollbooth-Action', action);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function classifyEdgeAction(
  pathname: string,
  status: number,
): 'intercept' | 'mcp' | 'discovery' {
  if (pathname === '/mcp') return 'mcp';
  if (
    pathname === '/.well-known/ard.json' ||
    pathname === '/.well-known/ai-catalog.json' ||
    pathname === '/.well-known/mcp/server-card.json' ||
    pathname === '/mcp/server-card' ||
    pathname === '/llms.txt'
  ) {
    return 'discovery';
  }
  return status === 402 ? 'intercept' : 'discovery';
}

function parsePositiveInt(
  raw: string | undefined,
  name: string,
): number | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  if (!/^\d+$/.test(raw.trim())) {
    throw new Error(`Invalid ${name}: expected a positive integer.`);
  }
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`Invalid ${name}: expected a positive integer.`);
  }
  return parsed;
}

function parseIssuedKeysJson(
  raw: string | undefined,
): readonly IssuedAgentKeyConfig[] | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('Invalid TOLLBOOTH_ISSUED_KEYS_JSON: must be valid JSON.');
  }
  if (!Array.isArray(parsed)) {
    throw new Error(
      'Invalid TOLLBOOTH_ISSUED_KEYS_JSON: expected a JSON array.',
    );
  }
  return parsed.map((item, idx) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(
        `Invalid TOLLBOOTH_ISSUED_KEYS_JSON[${idx}]: expected object.`,
      );
    }
    const rec = item as Record<string, unknown>;
    if (
      typeof rec.token !== 'string' ||
      !rec.token.trim() ||
      typeof rec.label !== 'string' ||
      !rec.label.trim() ||
      typeof rec.quotaCalls !== 'number' ||
      !Number.isSafeInteger(rec.quotaCalls) ||
      rec.quotaCalls < 0
    ) {
      throw new Error(
        `Invalid TOLLBOOTH_ISSUED_KEYS_JSON[${idx}]: requires token, label, and non-negative safe integer quotaCalls.`,
      );
    }
    return {
      token: rec.token,
      label: rec.label,
      quotaCalls: rec.quotaCalls,
    };
  });
}

function parseHttpsOrHttpOrigin(raw: string, name: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new Error(`Invalid ${name}: must be an http(s) URL.`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Invalid ${name}: must use http or https.`);
  }
  return parsed.origin;
}

function isNonCacheableResponse(headers: Headers): boolean {
  const cc = (headers.get('cache-control') ?? '').toLowerCase();
  return cc.includes('private') || cc.includes('no-store');
}

/**
 * Builds a Cloudflare Worker `fetch` handler around an `AgentTollbooth` instance.
 * Runs natively on Cloudflare Workers with zero Node.js dependencies.
 */
export function createCloudflareTollboothWorker<Env = Record<string, unknown>>(
  options: CloudflareTollboothOptions,
): CloudflareWorkerHandler<Env> {
  const upstreamOrigin = options.upstreamOrigin
    ? parseHttpsOrHttpOrigin(options.upstreamOrigin, 'upstreamOrigin')
    : undefined;
  const clientIpHeader = (
    options.clientIpHeader ?? 'cf-connecting-ip'
  ).toLowerCase();
  const maxMcpBodyBytes =
    options.maxMcpBodyBytes ?? DEFAULT_WORKER_MAX_MCP_BODY_BYTES;
  const maxRobotsBodyBytes =
    options.maxRobotsBodyBytes ?? DEFAULT_WORKER_MAX_ROBOTS_BYTES;
  const fetcher = options.fetcher ?? globalThis.fetch.bind(globalThis);

  const forwardRequest = async (
    request: Request,
    override?: { readonly redirect?: RequestRedirect; readonly headers?: Headers; readonly method?: string },
  ): Promise<Response> => {
    const isWsUpgrade =
      (request.headers.get('upgrade') ?? '').toLowerCase() === 'websocket';
    if (!upstreamOrigin) {
      if (!override && isWsUpgrade) return fetcher(request);
      const sourceHeaders = override?.headers ?? request.headers;
      const cleanedHeaders = stripHopByHopHeaders(sourceHeaders, {
        preserveUpgrade: isWsUpgrade,
      });
      const method = (override?.method ?? request.method).toUpperCase();
      const init: RequestInit = {
        method,
        headers: cleanedHeaders,
        redirect: override?.redirect ?? 'manual',
      };
      if (method !== 'GET' && method !== 'HEAD' && !override && request.body) {
        init.body = request.body;
      }
      return fetcher(new Request(request.url, init));
    }
    const target = buildSafeUpstreamUrl(request.url, upstreamOrigin);
    if (!target) {
      return new Response('Invalid request target.\n', {
        status: 400,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }
    const outgoingHeaders = stripHopByHopHeaders(
      override?.headers ?? request.headers,
      { stripHost: true, preserveUpgrade: isWsUpgrade },
    );
    const method = (override?.method ?? request.method).toUpperCase();
    const init: RequestInit = {
      method,
      headers: outgoingHeaders,
      redirect: override?.redirect ?? 'manual',
    };
    if (method !== 'GET' && method !== 'HEAD' && !override && request.body) {
      init.body = request.body;
    }
    return fetcher(new Request(target.href, init));
  };

  const handleAugmentedRobots = async (
    request: Request,
    method: 'GET' | 'HEAD',
  ): Promise<Response> => {
    // Never forward client credentials, conditional headers, or Range headers to
    // upstream /robots.txt; never follow off-origin redirects.
    const cleanHeaders = new Headers({ Accept: 'text/plain, */*;q=0.1' });
    const upstreamRes = await forwardRequest(request, {
      method,
      headers: cleanHeaders,
      redirect: 'manual',
    });

    // Preserve upstream errors (e.g. 503), redirects (3xx), and any unexpected
    // status verbatim so we never silently drop existing crawl restrictions.
    if (upstreamRes.status !== 200 && upstreamRes.status !== 404) {
      return withTollboothActionHeader(upstreamRes, 'pass');
    }

    // If upstream marked robots.txt (200 or 404) private/no-store, never
    // replace its caching policy with public shared caching.
    if (isNonCacheableResponse(upstreamRes.headers)) {
      return withTollboothActionHeader(upstreamRes, 'pass');
    }

    if (method === 'HEAD') {
      // Avoid fetching/buffering GET bodies on HEAD; serve clean headers only.
      return new Response(null, {
        status: 200,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'public, max-age=3600',
          'X-Tollbooth-Action': 'robots',
        },
      });
    }

    let upstreamBody = '';
    if (upstreamRes.status === 200) {
      try {
        const bytes = await readBoundedStream(
          upstreamRes.headers,
          upstreamRes.body,
          maxRobotsBodyBytes,
        );
        upstreamBody = UTF8_DECODER.decode(bytes);
      } catch (error) {
        if (error instanceof PayloadTooLargeError) {
          return new Response(
            'Upstream robots.txt exceeded safe augmentation size limit.\n',
            {
              status: 502,
              headers: {
                'Content-Type': 'text/plain; charset=utf-8',
                'Cache-Control': 'private, no-store, max-age=0',
                'X-Tollbooth-Action': 'robots',
              },
            },
          );
        }
        throw error;
      }
    }

    const combined = upstreamBody.trim()
      ? `${AI_SCRAPER_ROBOTS_BLOCK}\n${upstreamBody}`
      : AI_SCRAPER_ROBOTS_BLOCK;
    return new Response(combined, {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
        'X-Tollbooth-Action': 'robots',
      },
    });
  };

  return {
    async fetch(request: Request): Promise<Response> {
      const url = new URL(request.url);
      const method = request.method.toUpperCase();

      // Pass WebSocket upgrade requests directly to origin without edge interception.
      if ((request.headers.get('upgrade') ?? '').toLowerCase() === 'websocket') {
        return forwardRequest(request);
      }

      // Guard `/mcp` against oversized request bodies before parsing JSON.
      let edgeRequest = request;
      if (url.pathname === '/mcp' && method !== 'GET' && method !== 'HEAD') {
        try {
          const bodyBytes = await readBoundedStream(
            request.headers,
            request.body,
            maxMcpBodyBytes,
          );
          edgeRequest = new Request(request.url, {
            method,
            headers: new Headers(request.headers),
            body: bodyBytes.byteLength > 0 ? bodyBytes : undefined,
          });
        } catch (error) {
          if (error instanceof PayloadTooLargeError) {
            return new Response(
              JSON.stringify({
                jsonrpc: '2.0',
                id: null,
                error: {
                  code: -32600,
                  message: `Request body exceeds ${maxMcpBodyBytes} bytes.`,
                },
              }),
              {
                status: 413,
                headers: {
                  'Content-Type': 'application/json; charset=utf-8',
                  'X-Tollbooth-Action': 'mcp',
                },
              },
            );
          }
          throw error;
        }
      }

      // Optional robots.txt augmentation: prepend AI-scraper disallow directives
      // safely while preserving upstream error/redirect/private policies.
      if (
        options.augmentRobotsTxt &&
        (method === 'GET' || method === 'HEAD') &&
        url.pathname === '/robots.txt'
      ) {
        return handleAugmentedRobots(request, method);
      }

      const clientIp = request.headers.get(clientIpHeader)?.trim() || undefined;
      const edgeDecision = await options.tollbooth.handleEdge(edgeRequest, {
        clientIp,
        now: options.now ? options.now() : undefined,
      });
      if (edgeDecision) {
        return withTollboothActionHeader(
          edgeDecision,
          classifyEdgeAction(url.pathname, edgeDecision.status),
        );
      }

      const originResponse = await forwardRequest(request);
      return withTollboothActionHeader(originResponse, 'pass');
    },
  };
}

/**
 * Convenience factory that wires a Cloudflare Worker directly from Wrangler
 * `env` bindings plus the publisher's store catalog and knowledge monographs.
 */
export function createCloudflareTollboothFromEnv(
  env: CloudflareTollboothEnv,
  content: CloudflareTollboothContent,
): CloudflareWorkerHandler<CloudflareTollboothEnv> {
  if (!env.TOLLBOOTH_PUBLIC_ORIGIN?.trim()) {
    throw new Error('Missing required env binding: TOLLBOOTH_PUBLIC_ORIGIN');
  }
  if (!env.TOLLBOOTH_PUBLISHER_NAME?.trim()) {
    throw new Error('Missing required env binding: TOLLBOOTH_PUBLISHER_NAME');
  }
  if (!env.TOLLBOOTH_PAY_TO?.trim()) {
    throw new Error('Missing required env binding: TOLLBOOTH_PAY_TO');
  }

  const publicOrigin = parseHttpsOrHttpOrigin(
    env.TOLLBOOTH_PUBLIC_ORIGIN,
    'TOLLBOOTH_PUBLIC_ORIGIN',
  );
  const upstreamOrigin = env.TOLLBOOTH_UPSTREAM_ORIGIN?.trim()
    ? parseHttpsOrHttpOrigin(
        env.TOLLBOOTH_UPSTREAM_ORIGIN,
        'TOLLBOOTH_UPSTREAM_ORIGIN',
      )
    : undefined;

  const amountAtomic = (env.TOLLBOOTH_AMOUNT_ATOMIC ?? '2000').trim();
  if (!/^\d+$/.test(amountAtomic) || BigInt(amountAtomic) <= 0n) {
    throw new Error(
      'Invalid TOLLBOOTH_AMOUNT_ATOMIC: expected a positive integer string.',
    );
  }

  const tollbooth = new AgentTollbooth({
    publicOrigin,
    publisherName: env.TOLLBOOTH_PUBLISHER_NAME.trim(),
    governanceUrl: env.TOLLBOOTH_GOVERNANCE_URL?.trim() || undefined,
    pricing: {
      network: (env.TOLLBOOTH_NETWORK ?? 'eip155:8453').trim(),
      asset: (
        env.TOLLBOOTH_ASSET ?? '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
      ).trim(),
      payTo: env.TOLLBOOTH_PAY_TO.trim(),
      amountAtomic,
      maxTimeoutSeconds: parsePositiveInt(
        env.TOLLBOOTH_MAX_TIMEOUT_SECONDS,
        'TOLLBOOTH_MAX_TIMEOUT_SECONDS',
      ),
      receiptHmacSecret: env.TOLLBOOTH_RECEIPT_HMAC_SECRET?.trim() || undefined,
    },
    catalog: content.catalog,
    monographs: content.monographs,
    issuedKeys: parseIssuedKeysJson(env.TOLLBOOTH_ISSUED_KEYS_JSON),
    verifyPayment: content.verifyPayment,
    consumeAgentKey: content.consumeAgentKey,
    maxUncachedHtmlPagesPerWindow: parsePositiveInt(
      env.TOLLBOOTH_MAX_UNCACHED_HTML_PAGES,
      'TOLLBOOTH_MAX_UNCACHED_HTML_PAGES',
    ),
    behavioralWindowMs: parsePositiveInt(
      env.TOLLBOOTH_BEHAVIORAL_WINDOW_MS,
      'TOLLBOOTH_BEHAVIORAL_WINDOW_MS',
    ),
  });

  const augmentRobotsTxt =
    (env.TOLLBOOTH_AUGMENT_ROBOTS_TXT ?? '').trim().toLowerCase() === 'true' ||
    (env.TOLLBOOTH_AUGMENT_ROBOTS_TXT ?? '').trim() === '1';

  return createCloudflareTollboothWorker({
    tollbooth,
    upstreamOrigin,
    augmentRobotsTxt,
    clientIpHeader: content.clientIpHeader,
    maxMcpBodyBytes: content.maxMcpBodyBytes,
    maxRobotsBodyBytes: content.maxRobotsBodyBytes,
    fetcher: content.fetcher,
  });
}
