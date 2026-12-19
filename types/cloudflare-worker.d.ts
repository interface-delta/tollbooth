import { AgentTollbooth, type KnowledgeMonograph, type StoreProduct, type TollboothConfig } from './index.js';
export declare const DEFAULT_WORKER_MAX_MCP_BODY_BYTES: number;
export declare const DEFAULT_WORKER_MAX_ROBOTS_BYTES: number;
export interface CloudflareExecutionContextLike {
    waitUntil?(promise: Promise<unknown>): void;
    passThroughOnException?(): void;
}
export interface CloudflareWorkerHandler<Env = Record<string, unknown>> {
    fetch(request: Request, env?: Env, ctx?: CloudflareExecutionContextLike): Promise<Response>;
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
/**
 * Strictly validates that an incoming request URL can be safely rewritten onto
 * an explicit `upstreamOrigin` without open-redirect or path-confusion tricks.
 */
export declare function buildSafeUpstreamUrl(requestUrl: string, upstreamOrigin: string): URL | null;
/**
 * Builds a Cloudflare Worker `fetch` handler around an `AgentTollbooth` instance.
 * Runs natively on Cloudflare Workers with zero Node.js dependencies.
 */
export declare function createCloudflareTollboothWorker<Env = Record<string, unknown>>(options: CloudflareTollboothOptions): CloudflareWorkerHandler<Env>;
/**
 * Convenience factory that wires a Cloudflare Worker directly from Wrangler
 * `env` bindings plus the publisher's store catalog and knowledge monographs.
 */
export declare function createCloudflareTollboothFromEnv(env: CloudflareTollboothEnv, content: CloudflareTollboothContent): CloudflareWorkerHandler<CloudflareTollboothEnv>;
