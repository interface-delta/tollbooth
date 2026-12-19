import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, describe, it } from 'node:test';
import {
  buildSafeUpstreamUrl,
  createCloudflareTollboothFromEnv,
  createCloudflareTollboothWorker,
} from '../src/cloudflare-worker.ts';
import {
  createSignedX402PaymentHeader,
  type KnowledgeMonograph,
  type StoreProduct,
} from '../src/index.ts';
import {
  createMeAndQiTollbooth,
  DEMO_HMAC_SECRET,
  startSimulatedMeAndQiOrigin,
  type SimulatedOriginHandle,
} from '../src/fixtures/meandqi.ts';

const SAMPLE_CATALOG: readonly StoreProduct[] = [
  {
    sku: 'HERB-01',
    name: 'Organic Chrysanthemum Tea',
    category: 'herbs',
    summary: 'Whole dried flowers.',
    priceCents: 1850,
    currency: 'USD',
    inStock: true,
    productUrl: 'https://edge.example.org/shop/herb-01',
  },
];

const SAMPLE_MONOGRAPHS: readonly KnowledgeMonograph[] = [
  {
    id: 'migraines',
    path: '/guides/migraines',
    title: 'Acupuncture for Migraines',
    category: 'guides',
    summary: 'Structured monograph.',
    markdownBody: '# Acupuncture for Migraines\n\nStructured guide.',
  },
];

describe('Cloudflare Worker adapter (@interfacedelta/tollbooth/cloudflare)', () => {
  let origin: SimulatedOriginHandle;

  before(async () => {
    origin = await startSimulatedMeAndQiOrigin();
  });

  after(async () => {
    await origin?.close();
  });

  it('ships zero node:* imports or Buffer references in core and cloudflare dist bundles', () => {
    for (const rel of ['../dist/index.js', '../dist/cloudflare-worker.js']) {
      const code = fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
      assert.doesNotMatch(
        code,
        /from\s+['"]node:|import\s*\(\s*['"]node:|\bBuffer\b/,
        `${rel} must be 100% pure Web Standards for Cloudflare Workers`,
      );
    }
  });

  it('emits clean TypeScript declaration files for all exported package entrypoints', () => {
    for (const rel of [
      '../dist/index.d.ts',
      '../dist/node-proxy.d.ts',
      '../dist/cloudflare-worker.d.ts',
    ]) {
      const dts = fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
      assert.ok(dts.length > 100, `${rel} must be emitted`);
      assert.doesNotMatch(
        dts,
        /\.ts['"]/,
        `${rel} must not contain raw .ts relative specifiers`,
      );
    }
  });

  it('intercepts AI HTML scrapers at the edge in Zone Route mode with 0 origin calls and passes humans/Googlebot through', async () => {
    let originCalls = 0;
    const worker = createCloudflareTollboothWorker({
      tollbooth: createMeAndQiTollbooth('https://edge.example.org'),
      fetcher: async (req) => {
        originCalls += 1;
        return new Response(`ORIGIN_OK:${new URL(req.url).pathname}`, {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      },
    });

    const scraperRes = await worker.fetch(
      new Request('https://edge.example.org/tcm-education-center/migraines', {
        headers: {
          'user-agent': 'Mozilla/5.0 (Linux; Android 14) Google-Lens',
          'cf-connecting-ip': '66.249.79.10',
        },
      }),
    );
    assert.equal(scraperRes.status, 402);
    assert.equal(scraperRes.headers.get('x-tollbooth-action'), 'intercept');
    assert.ok(scraperRes.headers.get('payment-required'));
    assert.equal(originCalls, 0);

    const gbotRes = await worker.fetch(
      new Request('https://edge.example.org/tcm-education-center/migraines', {
        headers: {
          'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)',
          'cf-connecting-ip': '66.249.66.1',
        },
      }),
    );
    assert.equal(gbotRes.status, 200);
    assert.equal(gbotRes.headers.get('x-tollbooth-action'), 'pass');
    assert.equal(await gbotRes.text(), 'ORIGIN_OK:/tcm-education-center/migraines');
    assert.equal(originCalls, 1);
  });

  it('uses trusted CF-Connecting-IP (ignoring spoofed X-Forwarded-For) for behavioral HTML sweep detection', async () => {
    let nowMs = 1_700_000_000_000;
    const worker = createCloudflareTollboothWorker({
      tollbooth: createMeAndQiTollbooth('https://edge.example.org'),
      now: () => nowMs,
      fetcher: async () => new Response('<html>ok</html>', { status: 200 }),
    });

    // Sweep 17 distinct pages from the SAME CF-Connecting-IP while rotating spoofed X-Forwarded-For
    const statuses: number[] = [];
    for (let i = 0; i < 17; i += 1) {
      const res = await worker.fetch(
        new Request(`https://edge.example.org/herbs/herb-${i}`, {
          headers: {
            'user-agent': 'Mozilla/5.0 UndisclosedBot/1.0',
            'cf-connecting-ip': '198.51.100.77',
            'x-forwarded-for': `203.0.113.${i + 1}`,
          },
        }),
      );
      statuses.push(res.status);
    }
    assert.equal(statuses.slice(0, 15).every((s) => s === 200), true);
    assert.equal(statuses[15], 402);
    assert.equal(statuses[16], 402);

    // After the 60s window expires, the IP resets cleanly.
    nowMs += 61_000;
    const afterReset = await worker.fetch(
      new Request('https://edge.example.org/herbs/fresh', {
        headers: {
          'user-agent': 'Mozilla/5.0 UndisclosedBot/1.0',
          'cf-connecting-ip': '198.51.100.77',
        },
      }),
    );
    assert.equal(afterReset.status, 200);
  });

  it('serves /.well-known/mcp/server-card.json, ARD, /llms.txt, and enforces 413 cap + x402 replay protection on /mcp', async () => {
    const worker = createCloudflareTollboothWorker({
      tollbooth: createMeAndQiTollbooth('https://edge.example.org'),
      maxMcpBodyBytes: 512,
      fetcher: async () => new Response('unexpected origin call', { status: 500 }),
    });

    const cardRes = await worker.fetch(
      new Request('https://edge.example.org/.well-known/mcp/server-card.json'),
    );
    assert.equal(cardRes.status, 200);
    assert.equal(cardRes.headers.get('x-tollbooth-action'), 'discovery');
    assert.ok(cardRes.headers.get('etag')?.startsWith('"sha256-'));
    const cardJson = (await cardRes.json()) as {
      name: string;
      websiteUrl: string;
    };
    assert.equal(cardJson.name, 'org.example.edge/tollbooth');
    assert.equal(cardJson.websiteUrl, 'https://edge.example.org');

    // ETag 304 conditional check works with pure Web Crypto SHA-256
    const card304 = await worker.fetch(
      new Request('https://edge.example.org/.well-known/mcp/server-card.json', {
        headers: { 'if-none-match': cardRes.headers.get('etag')! },
      }),
    );
    assert.equal(card304.status, 304);

    // Oversized /mcp body returns 413 without parsing
    const huge = await worker.fetch(
      new Request('https://edge.example.org/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: 'x'.repeat(1024),
      }),
    );
    assert.equal(huge.status, 413);

    // Valid x402 payment succeeds once and rejects replay
    const resource =
      'https://edge.example.org/mcp#read_knowledge_monograph:acupuncture-for-migraines';
    const sig = await createSignedX402PaymentHeader({
      payer: '0xCloudflareBuyer',
      resource,
      amountAtomic: '2000',
      payTo: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
      network: 'eip155:8453',
      nonce: 'cf-nonce-001',
      secret: DEMO_HMAC_SECRET,
    });
    const makePaidCall = () =>
      worker.fetch(
        new Request('https://edge.example.org/mcp', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'payment-signature': sig,
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: {
              name: 'read_knowledge_monograph',
              arguments: { id: 'acupuncture-for-migraines' },
            },
          }),
        }),
      );
    const first = await makePaidCall();
    assert.equal(first.status, 200);
    assert.equal(first.headers.get('x-tollbooth-action'), 'mcp');
    assert.ok(first.headers.get('payment-response'));

    const replay = await makePaidCall();
    assert.equal(replay.status, 402);
  });

  it('safely proxies allowed traffic to an explicit upstreamOrigin and augments robots.txt when enabled', async () => {
    origin.resetStats();
    const worker = createCloudflareTollboothWorker({
      tollbooth: createMeAndQiTollbooth('https://edge.example.org'),
      upstreamOrigin: origin.url,
      augmentRobotsTxt: true,
    });

    assert.equal(
      buildSafeUpstreamUrl('https://edge.example.org//evil.com/x', origin.url),
      null,
    );
    assert.equal(
      buildSafeUpstreamUrl('https://edge.example.org/a\\b', origin.url),
      null,
    );

    const humanRes = await worker.fetch(
      new Request('https://edge.example.org/herb-database/ginseng', {
        headers: {
          'user-agent': 'Mozilla/5.0 Chrome/134.0.0.0',
          'cf-connecting-ip': '203.0.113.10',
        },
      }),
    );
    assert.equal(humanRes.status, 200);
    assert.equal(humanRes.headers.get('x-tollbooth-action'), 'pass');
    assert.ok((await humanRes.text()).length > 150_000);
    assert.equal(origin.stats.fullHtmlRenders, 1);

    const robotsRes = await worker.fetch(
      new Request('https://edge.example.org/robots.txt'),
    );
    assert.equal(robotsRes.status, 200);
    assert.equal(robotsRes.headers.get('x-tollbooth-action'), 'robots');
    const robotsText = await robotsRes.text();
    assert.match(robotsText, /User-agent: Google-Lens/);
    assert.match(robotsText, /User-agent: Meta-ExternalFetcher/);
    assert.match(robotsText, /Disallow: \//);
  });

  it('builds a Worker cleanly from Wrangler env bindings and fails closed on invalid env values', async () => {
    assert.throws(
      () =>
        createCloudflareTollboothFromEnv(
          {
            TOLLBOOTH_PUBLIC_ORIGIN: 'ftp://bad.example',
            TOLLBOOTH_PUBLISHER_NAME: 'Bad',
            TOLLBOOTH_PAY_TO: '0x1234',
          },
          { catalog: SAMPLE_CATALOG, monographs: SAMPLE_MONOGRAPHS },
        ),
      /TOLLBOOTH_PUBLIC_ORIGIN/,
    );

    assert.throws(
      () =>
        createCloudflareTollboothFromEnv(
          {
            TOLLBOOTH_PUBLIC_ORIGIN: 'https://edge.example.org',
            TOLLBOOTH_PUBLISHER_NAME: 'Edge Pub',
            TOLLBOOTH_PAY_TO: '0x1234',
            TOLLBOOTH_ISSUED_KEYS_JSON: '{not-json',
          },
          { catalog: SAMPLE_CATALOG, monographs: SAMPLE_MONOGRAPHS },
        ),
      /TOLLBOOTH_ISSUED_KEYS_JSON/,
    );

    const envWorker = createCloudflareTollboothFromEnv(
      {
        TOLLBOOTH_PUBLIC_ORIGIN: 'https://edge.example.org',
        TOLLBOOTH_PUBLISHER_NAME: 'Edge Pub',
        TOLLBOOTH_PAY_TO: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
        TOLLBOOTH_AMOUNT_ATOMIC: '1500',
        TOLLBOOTH_AUGMENT_ROBOTS_TXT: 'true',
        TOLLBOOTH_ISSUED_KEYS_JSON: JSON.stringify([
          { token: 'partner-token-1', label: 'Partner', quotaCalls: 2 },
        ]),
      },
      {
        catalog: SAMPLE_CATALOG,
        monographs: SAMPLE_MONOGRAPHS,
        fetcher: async () => new Response('ok', { status: 200 }),
      },
    );

    const keyed = await envWorker.fetch(
      new Request('https://edge.example.org/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer partner-token-1',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'read_knowledge_monograph',
            arguments: { id: 'migraines' },
          },
        }),
      }),
    );
    assert.equal(keyed.status, 200);
    const body = (await keyed.json()) as {
      result: {
        structuredContent: {
          settlement: { settlement: string; remainingQuota: number };
        };
      };
    };
    assert.equal(body.result.structuredContent.settlement.settlement, 'agent_key');
    assert.equal(body.result.structuredContent.settlement.remainingQuota, 1);
  });

  it('blocks 10-way concurrent x402 payment replay with the same nonce', async () => {
    const worker = createCloudflareTollboothWorker({
      tollbooth: createMeAndQiTollbooth('https://edge.example.org'),
      fetcher: async () => new Response('ok'),
    });
    const resource =
      'https://edge.example.org/mcp#read_knowledge_monograph:acupuncture-for-migraines';
    const sig = await createSignedX402PaymentHeader({
      payer: '0xConcurrentAttacker',
      resource,
      amountAtomic: '2000',
      payTo: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
      network: 'eip155:8453',
      nonce: 'race-nonce-001',
      secret: DEMO_HMAC_SECRET,
    });
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        worker.fetch(
          new Request('https://edge.example.org/mcp', {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'payment-signature': sig,
            },
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              method: 'tools/call',
              params: {
                name: 'read_knowledge_monograph',
                arguments: { id: 'acupuncture-for-migraines' },
              },
            }),
          }),
        ),
      ),
    );
    const statuses = results.map((r) => r.status);
    assert.equal(statuses.filter((s) => s === 200).length, 1);
    assert.equal(statuses.filter((s) => s === 402).length, 9);
  });

  it('hardens robots.txt augmentation against credential leaks, 503/302 policy loss, private cache poisoning, HEAD buffering, and oversized bodies', async () => {
    let seenHeaders: Headers | null = null;
    let seenRedirect: RequestRedirect | undefined;
    let seenMethod = '';
    let mockResponse: () => Response = () => new Response('User-agent: *\nAllow: /\n', { status: 200 });

    const worker = createCloudflareTollboothWorker({
      tollbooth: createMeAndQiTollbooth('https://edge.example.org'),
      augmentRobotsTxt: true,
      maxRobotsBodyBytes: 64,
      fetcher: async (input) => {
        const req = input as Request;
        seenHeaders = new Headers(req.headers);
        seenRedirect = req.redirect;
        seenMethod = req.method;
        return mockResponse();
      },
    });

    // 1. Strips cookies, Authorization, conditional and Range headers; enforces redirect: 'manual'
    const okRes = await worker.fetch(
      new Request('https://edge.example.org/robots.txt', {
        headers: {
          cookie: 'session=secret',
          authorization: 'Bearer topsecret',
          'if-none-match': '"abc"',
          range: 'bytes=0-10',
        },
      }),
    );
    assert.equal(okRes.status, 200);
    assert.equal(seenRedirect, 'manual');
    assert.equal(seenHeaders!.get('cookie'), null);
    assert.equal(seenHeaders!.get('authorization'), null);
    assert.equal(seenHeaders!.get('if-none-match'), null);
    assert.equal(seenHeaders!.get('range'), null);

    // 2. Preserves upstream 503 (never replaces with 200)
    mockResponse = () => new Response('Service Unavailable', { status: 503 });
    const res503 = await worker.fetch(new Request('https://edge.example.org/robots.txt'));
    assert.equal(res503.status, 503);

    // 3. Preserves upstream 302 redirect verbatim
    mockResponse = () =>
      new Response(null, { status: 302, headers: { location: 'https://other.example/robots.txt' } });
    const res302 = await worker.fetch(new Request('https://edge.example.org/robots.txt'));
    assert.equal(res302.status, 302);

    // 4. Preserves upstream Cache-Control: private, no-store (never turns public)
    mockResponse = () =>
      new Response('User-agent: *\nDisallow: /private\n', {
        status: 200,
        headers: { 'cache-control': 'private, no-store' },
      });
    const resPrivate = await worker.fetch(new Request('https://edge.example.org/robots.txt'));
    assert.equal(resPrivate.status, 200);
    assert.match(resPrivate.headers.get('cache-control') ?? '', /private/);

    // 4b. Preserves upstream 404 with private/no-store (never converts to public 200)
    mockResponse = () =>
      new Response('Not found', {
        status: 404,
        headers: { 'cache-control': 'private, no-store' },
      });
    const resPrivate404 = await worker.fetch(new Request('https://edge.example.org/robots.txt'));
    assert.equal(resPrivate404.status, 404);
    assert.match(resPrivate404.headers.get('cache-control') ?? '', /private/);

    // 5. HEAD sends HEAD upstream and returns empty body without GET buffering
    mockResponse = () => new Response(null, { status: 200 });
    const resHead = await worker.fetch(
      new Request('https://edge.example.org/robots.txt', { method: 'HEAD' }),
    );
    assert.equal(resHead.status, 200);
    assert.equal(seenMethod, 'HEAD');
    assert.equal(await resHead.text(), '');

    // 6. Rejects oversized upstream robots.txt with 502
    mockResponse = () => new Response('x'.repeat(256), { status: 200 });
    const resBig = await worker.fetch(new Request('https://edge.example.org/robots.txt'));
    assert.equal(resBig.status, 502);
  });

  it('strips Connection-nominated hop-by-hop headers, rejects unsafe quotas, preserves WebSocket passthrough, and supports consumeAgentKey hook', async () => {
    // Unsafe 1e100 quotaCalls rejected
    assert.throws(
      () =>
        createCloudflareTollboothFromEnv(
          {
            TOLLBOOTH_PUBLIC_ORIGIN: 'https://edge.example.org',
            TOLLBOOTH_PUBLISHER_NAME: 'Edge Pub',
            TOLLBOOTH_PAY_TO: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
            TOLLBOOTH_ISSUED_KEYS_JSON: JSON.stringify([
              { token: 'k', label: 'Bad', quotaCalls: 1e100 },
            ]),
          },
          { catalog: SAMPLE_CATALOG, monographs: SAMPLE_MONOGRAPHS },
        ),
      /safe integer/,
    );

    // Connection-nominated hop-by-hop headers stripped on request & response
    let forwardedHeaders: Headers | null = null;
    const fakeWsResponse = {
      status: 101,
      webSocket: { marker: 'cf-ws-handle' },
      headers: new Headers({ upgrade: 'websocket' }),
    } as unknown as Response;

    const worker = createCloudflareTollboothWorker({
      tollbooth: createMeAndQiTollbooth('https://edge.example.org'),
      upstreamOrigin: 'https://origin.example.org',
      fetcher: async (input) => {
        const req = input as Request;
        forwardedHeaders = new Headers(req.headers);
        if ((req.headers.get('upgrade') ?? '').toLowerCase() === 'websocket') {
          return fakeWsResponse;
        }
        return new Response('ok', {
          status: 200,
          headers: {
            connection: 'x-resp-hop',
            'x-resp-hop': 'secret',
            'proxy-connection': 'keep-alive',
            'x-keep': 'yes',
          },
        });
      },
    });

    const passRes = await worker.fetch(
      new Request('https://edge.example.org/about', {
        headers: {
          connection: 'x-req-hop',
          'x-req-hop': 'drop-me',
          'proxy-connection': 'keep-alive',
          'x-safe': 'keep-me',
        },
      }),
    );
    assert.equal(forwardedHeaders!.get('x-req-hop'), null);
    assert.equal(forwardedHeaders!.get('proxy-connection'), null);
    assert.equal(forwardedHeaders!.get('x-safe'), 'keep-me');
    assert.equal(passRes.headers.get('x-resp-hop'), null);
    assert.equal(passRes.headers.get('proxy-connection'), null);
    assert.equal(passRes.headers.get('x-keep'), 'yes');

    // Zone-route mode also strips Connection-nominated hop-by-hop headers
    let zoneForwardedHeaders: Headers | null = null;
    const zoneWorker = createCloudflareTollboothWorker({
      tollbooth: createMeAndQiTollbooth('https://edge.example.org'),
      fetcher: async (input) => {
        zoneForwardedHeaders = new Headers((input as Request).headers);
        return new Response('ok', { status: 200 });
      },
    });
    await zoneWorker.fetch(
      new Request('https://edge.example.org/about', {
        headers: {
          connection: 'x-zone-hop',
          'x-zone-hop': 'strip-me',
          'proxy-connection': 'keep-alive',
          'x-zone-keep': 'yes',
        },
      }),
    );
    assert.equal(zoneForwardedHeaders!.get('x-zone-hop'), null);
    assert.equal(zoneForwardedHeaders!.get('proxy-connection'), null);
    assert.equal(zoneForwardedHeaders!.get('x-zone-keep'), 'yes');

    // WebSocket upgrade passes straight through without dropping webSocket handle
    const wsRes = await worker.fetch(
      new Request('https://edge.example.org/ws', {
        headers: { upgrade: 'websocket', connection: 'Upgrade' },
      }),
    );
    assert.equal(wsRes, fakeWsResponse);
    assert.equal(forwardedHeaders!.get('upgrade'), 'websocket');

    // Durable consumeAgentKey hook works across calls
    let remaining = 1;
    const hookedWorker = createCloudflareTollboothFromEnv(
      {
        TOLLBOOTH_PUBLIC_ORIGIN: 'https://edge.example.org',
        TOLLBOOTH_PUBLISHER_NAME: 'Edge Pub',
        TOLLBOOTH_PAY_TO: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
      },
      {
        catalog: SAMPLE_CATALOG,
        monographs: SAMPLE_MONOGRAPHS,
        consumeAgentKey: async ({ token }) => {
          if (token === 'kv-key' && remaining > 0) {
            remaining -= 1;
            return { valid: true, remainingQuota: remaining };
          }
          return { valid: false };
        },
      },
    );
    const callKv = () =>
      hookedWorker.fetch(
        new Request('https://edge.example.org/mcp', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: 'Bearer kv-key',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'read_knowledge_monograph', arguments: { id: 'migraines' } },
          }),
        }),
      );
    assert.equal((await callKv()).status, 200);
    assert.equal((await callKv()).status, 402);
  });
});
