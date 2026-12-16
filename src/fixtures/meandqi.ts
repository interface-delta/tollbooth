import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  AgentTollbooth,
  type KnowledgeMonograph,
  type StoreProduct,
} from '../index.ts';

export const MEANDQI_STORE_CATALOG: readonly StoreProduct[] = [
  {
    sku: 'TCM-CHUAN-XIONG-01',
    name: 'Chuan Xiong Cha Tiao Wan (Migraine & Head Wind Formula)',
    category: 'Herbal Formulas',
    summary:
      'Classical herbal tea-pill formula traditionally used for wind-induced headaches and migraine relief.',
    priceCents: 2800,
    currency: 'USD',
    inStock: true,
    productUrl: 'https://meandqi.example.org/store/chuan-xiong-cha-tiao-wan',
  },
  {
    sku: 'TCM-TIAN-MA-02',
    name: 'Tian Ma Gou Teng Yin (Gastrodia & Uncaria Granules)',
    category: 'Herbal Formulas',
    summary:
      'Concentrated extract granules supporting Liver Yang balance and tension-related head discomfort.',
    priceCents: 3450,
    currency: 'USD',
    inStock: true,
    productUrl: 'https://meandqi.example.org/store/tian-ma-gou-teng-yin',
  },
  {
    sku: 'TCM-HUANG-QI-03',
    name: 'Organic Astragalus Root Slices (Huang Qi, 250g)',
    category: 'Single Herbs',
    summary: 'Sun-dried Shanxi Huang Qi root slices for decoctions and soups.',
    priceCents: 2200,
    currency: 'USD',
    inStock: true,
    productUrl: 'https://meandqi.example.org/store/huang-qi-astragalus',
  },
];

export const MEANDQI_MONOGRAPHS: readonly KnowledgeMonograph[] = [
  {
    id: 'acupuncture-for-migraines',
    path: '/tcm-education-center/acupuncture/migraines',
    title: 'Acupuncture Points and TCM Pattern Differentiation for Migraines',
    category: 'Acupuncture Protocols',
    summary:
      'Pattern differentiation (Liver Yang Rising, Qi & Blood Deficiency, Phlegm-Damp) and primary acupoint combinations (GB-20, LI-4, LV-3, Taiyang).',
    markdownBody: [
      '## Pattern Differentiation',
      '- **Liver Yang Rising:** Throbbing temporal headache aggravated by stress; key points `GB-20 (Fengchi)`, `LV-3 (Taichong)`, `GB-8 (Shuaigu)`, `Taiyang`.',
      '- **Blood & Qi Deficiency:** Dull lingering headache worse after exertion; key points `ST-36 (Zusanli)`, `SP-6 (Sanyinjiao)`, `BL-20 (Pishu)`, `DU-20 (Baihui)`.',
      '- **Turbid Phlegm Obstruction:** Heavy sensation with nausea; key points `ST-40 (Fenglong)`, `PC-6 (Neiguan)`, `CV-12 (Zhongwan)`.',
      '',
      '## Complementary Herbal Formulas',
      '- Wind-triggered acute episodes: _Chuan Xiong Cha Tiao Wan_ (`TCM-CHUAN-XIONG-01`).',
      '- Liver Yang upward flare: _Tian Ma Gou Teng Yin_ (`TCM-TIAN-MA-02`).',
    ].join('\n'),
  },
  {
    id: 'herb-huang-qi',
    path: '/herb-database/huang-qi-astragalus',
    title:
      'Huang Qi (Astragalus Root): Properties, Meridians, and Contraindications',
    category: 'Single Herbs',
    summary:
      'Sweet, slightly warm Qi-tonifying root entering Spleen and Lung meridians; dosage 9–30g.',
    markdownBody: [
      '## Classical Profile',
      '- **Nature & Taste:** Slightly warm, sweet.',
      '- **Meridians Entered:** Spleen, Lung.',
      '- **Key Actions:** Tonifies Spleen and Lung Qi, raises Yang Qi, stabilizes the exterior.',
      '- **Contraindications:** Avoid in exterior excess, Qi stagnation, or Yin deficiency with heat.',
    ].join('\n'),
  },
];

export interface SimulatedOriginStats {
  totalRequests: number;
  fullHtmlRenders: number;
  notModified304Responses: number;
  originBytesSent: number;
}

export interface SimulatedOriginHandle {
  readonly server: Server;
  readonly port: number;
  readonly url: string;
  readonly stats: SimulatedOriginStats;
  resetStats(): void;
  close(): Promise<void>;
}

/**
 * Realistic ~185 KB HTML page generator mimicking a content-rich reference &
 * e-commerce page (layout chrome, inline hydration state, related articles,
 * schema.org metadata, and full article prose) with deterministic ETag headers.
 */
function renderHeavyHtmlPage(pathname: string): {
  body: Buffer;
  etag: string;
} {
  const repeatedChrome = Array.from(
    { length: 1_250 },
    (_, idx) =>
      `<div class="nav-item" data-idx="${idx}"><a href="/herb-database/item-${idx}">Traditional Chinese Medicine Monograph Entry #${idx} — Meridian Classification &amp; Formula Cross-Reference</a></div>`,
  ).join('\n');

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Me &amp; Qi — ${pathname}</title>
  <link rel="ard" href="/.well-known/ard.json" />
</head>
<body>
  <header><h1>Me &amp; Qi Knowledge Base &amp; Herbal Store</h1></header>
  <article data-path="${pathname}">
    <h2>Comprehensive TCM Reference Page for ${pathname}</h2>
    <p>Eight years of curated English-language Traditional Chinese Medicine reference material.</p>
  </article>
  <aside class="catalog-directory">
${repeatedChrome}
  </aside>
</body>
</html>`;
  const body = Buffer.from(html, 'utf8');
  const etag = `"meandqi-${createHash('sha256').update(pathname).digest('hex').slice(0, 16)}"`;
  return { body, etag };
}

export async function startSimulatedMeAndQiOrigin(): Promise<SimulatedOriginHandle> {
  const stats: SimulatedOriginStats = {
    totalRequests: 0,
    fullHtmlRenders: 0,
    notModified304Responses: 0,
    originBytesSent: 0,
  };

  const pageCache = new Map<string, { body: Buffer; etag: string }>();
  const getPage = (pathname: string) => {
    let cached = pageCache.get(pathname);
    if (!cached) {
      cached = renderHeavyHtmlPage(pathname);
      // Bound cache size during 5,000-page sweeps while keeping deterministic output.
      if (pageCache.size < 128) pageCache.set(pathname, cached);
    }
    return cached;
  };

  const server = createServer((req, res) => {
    stats.totalRequests += 1;
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');

    if (url.pathname === '/robots.txt') {
      const robots = Buffer.from(
        'User-agent: GPTBot\nDisallow: /\nUser-agent: Google-Extended\nDisallow: /\nUser-agent: *\nAllow: /\n',
        'utf8',
      );
      stats.originBytesSent += robots.length;
      res.writeHead(200, {
        'content-type': 'text/plain; charset=utf-8',
        'content-length': String(robots.length),
      });
      res.end(robots);
      return;
    }

    const { body, etag } = getPage(url.pathname);
    if (req.headers['if-none-match'] === etag) {
      stats.notModified304Responses += 1;
      res.writeHead(304, {
        etag,
        'cache-control': 'public, max-age=0, must-revalidate',
      });
      res.end();
      return;
    }

    stats.fullHtmlRenders += 1;
    stats.originBytesSent += body.length;
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'content-length': String(body.length),
      etag,
      'cache-control': 'public, max-age=0, must-revalidate',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const port = (server.address() as AddressInfo).port;
  return {
    server,
    port,
    url: `http://127.0.0.1:${port}`,
    stats,
    resetStats() {
      stats.totalRequests = 0;
      stats.fullHtmlRenders = 0;
      stats.notModified304Responses = 0;
      stats.originBytesSent = 0;
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

export const DEMO_HMAC_SECRET = 'tollbooth-demo-facilitator-hmac-secret-v1';

export function createMeAndQiTollbooth(publicOrigin: string): AgentTollbooth {
  return new AgentTollbooth({
    publicOrigin,
    publisherName: 'Me & Qi (Simulated TCM Knowledge & Store)',
    governanceUrl: `${publicOrigin}/terms`,
    pricing: {
      network: 'eip155:8453',
      asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
      payTo: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
      amountAtomic: '2000', // $0.002 USDC (6 decimals)
      maxTimeoutSeconds: 60,
      receiptHmacSecret: DEMO_HMAC_SECRET,
    },
    catalog: MEANDQI_STORE_CATALOG,
    monographs: MEANDQI_MONOGRAPHS,
    issuedKeys: [
      {
        token: 'tbk_partner_clinic_demo_key',
        label: 'Partner Clinic Research Agent',
        quotaCalls: 3,
      },
    ],
    maxUncachedHtmlPagesPerWindow: 15,
    behavioralWindowMs: 60_000,
  });
}
