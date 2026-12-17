import {
  createCloudflareTollboothFromEnv,
  type CloudflareExecutionContextLike,
  type CloudflareTollboothEnv,
  type CloudflareWorkerHandler,
} from '../../src/cloudflare-worker.ts';
import type { KnowledgeMonograph, StoreProduct } from '../../src/index.ts';

/**
 * Replace these sample items with your site's own products (free discovery +
 * direct merchant checkout links) and reference monographs (x402-metered or
 * agent-key-gated structured reading).
 */
const SITE_CATALOG: readonly StoreProduct[] = [
  {
    sku: 'STARTER-001',
    name: 'Example Flagship Product',
    category: 'featured',
    summary: 'Direct-from-publisher flagship product.',
    priceCents: 2900,
    currency: 'USD',
    inStock: true,
    productUrl: 'https://yourdomain.com/shop/starter-001',
  },
];

const SITE_MONOGRAPHS: readonly KnowledgeMonograph[] = [
  {
    id: 'flagship-guide',
    path: '/guides/flagship-guide',
    title: 'Flagship Reference Guide',
    category: 'guides',
    summary:
      'Structured markdown version of our flagship reference guide for AI agents.',
    markdownBody:
      '# Flagship Reference Guide\n\nStructured publisher reference content served over MCP.',
  },
];

let cachedHandler: CloudflareWorkerHandler<CloudflareTollboothEnv> | null = null;
let cachedEnvSignature: string | null = null;

function envSignature(env: CloudflareTollboothEnv): string {
  return JSON.stringify([
    env.TOLLBOOTH_PUBLIC_ORIGIN ?? '',
    env.TOLLBOOTH_PUBLISHER_NAME ?? '',
    env.TOLLBOOTH_GOVERNANCE_URL ?? '',
    env.TOLLBOOTH_UPSTREAM_ORIGIN ?? '',
    env.TOLLBOOTH_PAY_TO ?? '',
    env.TOLLBOOTH_NETWORK ?? '',
    env.TOLLBOOTH_ASSET ?? '',
    env.TOLLBOOTH_AMOUNT_ATOMIC ?? '',
    env.TOLLBOOTH_MAX_TIMEOUT_SECONDS ?? '',
    env.TOLLBOOTH_RECEIPT_HMAC_SECRET ?? '',
    env.TOLLBOOTH_MAX_UNCACHED_HTML_PAGES ?? '',
    env.TOLLBOOTH_BEHAVIORAL_WINDOW_MS ?? '',
    env.TOLLBOOTH_AUGMENT_ROBOTS_TXT ?? '',
    env.TOLLBOOTH_ISSUED_KEYS_JSON ?? '',
  ]);
}

function getHandler(
  env: CloudflareTollboothEnv,
): CloudflareWorkerHandler<CloudflareTollboothEnv> {
  const sig = envSignature(env);
  if (cachedHandler && cachedEnvSignature === sig) {
    return cachedHandler;
  }
  cachedHandler = createCloudflareTollboothFromEnv(env, {
    catalog: SITE_CATALOG,
    monographs: SITE_MONOGRAPHS,
  });
  cachedEnvSignature = sig;
  return cachedHandler;
}

export default {
  async fetch(
    request: Request,
    env: CloudflareTollboothEnv,
    ctx: CloudflareExecutionContextLike,
  ): Promise<Response> {
    return getHandler(env).fetch(request, env, ctx);
  },
};
