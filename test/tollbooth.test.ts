import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import {
  AgentTollbooth,
  createSignedX402PaymentHeader,
} from '../src/index.ts';
import {
  createMeAndQiTollbooth,
  DEMO_HMAC_SECRET,
  startSimulatedMeAndQiOrigin,
  type SimulatedOriginHandle,
} from '../src/fixtures/meandqi.ts';
import {
  parseSafeOriginFormTarget,
  startTollboothNodeProxy,
  type NodeProxyHandle,
} from '../src/node-proxy.ts';

describe('@interfacedelta/tollbooth standalone suite', () => {
  let origin: SimulatedOriginHandle;
  let tollbooth: AgentTollbooth;
  let proxy: NodeProxyHandle;

  before(async () => {
    origin = await startSimulatedMeAndQiOrigin();
    tollbooth = createMeAndQiTollbooth('https://meandqi.example.org');
    proxy = await startTollboothNodeProxy({
      tollbooth,
      upstreamOrigin: origin.url,
      trustClientIpHeader: 'x-real-ip',
    });
  });

  after(async () => {
    await proxy?.close();
    await origin?.close();
  });

  it('intercepts Google-Lens and Meta fetchers at the edge with 0 origin hits', async () => {
    origin.resetStats();
    for (const ua of [
      'Mozilla/5.0 (Linux; Android 14) Google-Lens',
      'Mozilla/5.0 (compatible; meta-externalagent/1.1)',
      'Mozilla/5.0 (compatible; Meta-ExternalFetcher/1.1)',
      'Mozilla/5.0 (compatible; GPTBot/1.2)',
    ]) {
      const res = await fetch(
        `${proxy.url}/tcm-education-center/acupuncture/migraines`,
        {
          headers: { 'user-agent': ua, 'x-real-ip': '66.249.79.10' },
        },
      );
      assert.equal(res.status, 402);
      assert.ok(res.headers.get('payment-required'));
      assert.match(res.headers.get('link') ?? '', /\/\.well-known\/ard\.json/);
      const body = (await res.json()) as {
        error: string;
        mcpEndpoint: string;
        x402Version: number;
      };
      assert.equal(body.error, 'AGENT_INTERFACE_REQUIRED');
      assert.equal(body.mcpEndpoint, 'https://meandqi.example.org/mcp');
      assert.equal(body.x402Version, 2);
    }
    assert.equal(origin.stats.totalRequests, 0);
    assert.equal(origin.stats.fullHtmlRenders, 0);
  });

  it('preserves classic Googlebot, social media link previews, and human ETag 304 caching', async () => {
    origin.resetStats();
    const gbot = await fetch(`${proxy.url}/herb-database/ginseng`, {
      headers: {
        'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)',
        'x-real-ip': '66.249.66.2',
      },
    });
    assert.equal(gbot.status, 200);
    const gbotText = await gbot.text();
    assert.ok(gbotText.length > 150_000);

    const preview = await fetch(`${proxy.url}/herb-database/ginseng`, {
      headers: {
        'user-agent': 'facebookexternalhit/1.1',
        'x-real-ip': '173.252.88.1',
      },
    });
    assert.equal(preview.status, 200);
    await preview.arrayBuffer();

    const human1 = await fetch(`${proxy.url}/herb-database/ginseng`, {
      headers: {
        'user-agent': 'Mozilla/5.0 Chrome/134.0.0.0',
        'x-real-ip': '203.0.113.99',
      },
    });
    assert.equal(human1.status, 200);
    const etag = human1.headers.get('etag');
    assert.ok(etag);
    await human1.arrayBuffer();

    const human2 = await fetch(`${proxy.url}/herb-database/ginseng`, {
      headers: {
        'user-agent': 'Mozilla/5.0 Chrome/134.0.0.0',
        'x-real-ip': '203.0.113.99',
        'if-none-match': etag!,
      },
    });
    assert.equal(human2.status, 304);
    assert.equal(origin.stats.notModified304Responses, 1);
  });

  it('trips behavioral circuit-breaker when an unnamed scraper sweeps >15 distinct pages ignoring ETag', async () => {
    origin.resetStats();
    const statuses: number[] = [];
    for (let i = 0; i < 20; i += 1) {
      const res = await fetch(`${proxy.url}/formulas/formula-${i}`, {
        headers: {
          'user-agent': 'Mozilla/5.0 UndisclosedAiFetcher/1.0',
          'x-real-ip': '192.0.2.200',
        },
      });
      await res.arrayBuffer();
      statuses.push(res.status);
    }
    assert.ok(statuses.slice(0, 15).every((s) => s === 200));
    assert.ok(statuses.slice(15).every((s) => s === 402));
    assert.equal(origin.stats.fullHtmlRenders, 15);
  });

  it('serves ARD, Server Card, free commerce checkout, and x402-gated monographs with replay protection', async () => {
    const ardRes = await fetch(`${proxy.url}/.well-known/ard.json`);
    assert.equal(ardRes.status, 200);
    const cardRes = await fetch(`${proxy.url}/mcp/server-card`);
    assert.equal(cardRes.status, 200);
    const card = (await cardRes.json()) as { description: string; title: string };
    assert.ok(card.description.length <= 100);
    assert.ok(card.title.length <= 100);

    const checkoutRes = await fetch(`${proxy.url}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'c2',
        method: 'tools/call',
        params: {
          name: 'create_direct_checkout',
          arguments: { items: [{ sku: 'TCM-CHUAN-XIONG-01', quantity: 1 }] },
        },
      }),
    });
    assert.equal(checkoutRes.status, 200);

    const unpaid = await fetch(`${proxy.url}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'm1',
        method: 'tools/call',
        params: {
          name: 'read_knowledge_monograph',
          arguments: { id: 'acupuncture-for-migraines' },
        },
      }),
    });
    assert.equal(unpaid.status, 402);
    const challengeHeader = unpaid.headers.get('payment-required')!;
    const decodedChallenge = JSON.parse(
      Buffer.from(challengeHeader, 'base64').toString('utf8'),
    ) as { resource: string };

    const sig = await createSignedX402PaymentHeader({
      payer: '0xBuyer123',
      resource: decodedChallenge.resource,
      amountAtomic: '2000',
      payTo: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
      network: 'eip155:8453',
      nonce: 'unique-nonce-001',
      secret: DEMO_HMAC_SECRET,
    });
    const paid = await fetch(`${proxy.url}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'payment-signature': sig },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'm2',
        method: 'tools/call',
        params: {
          name: 'read_knowledge_monograph',
          arguments: { id: 'acupuncture-for-migraines' },
        },
      }),
    });
    assert.equal(paid.status, 200);

    const replay = await fetch(`${proxy.url}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'payment-signature': sig },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'm3',
        method: 'tools/call',
        params: {
          name: 'read_knowledge_monograph',
          arguments: { id: 'acupuncture-for-migraines' },
        },
      }),
    });
    assert.equal(replay.status, 402);
  });

  it('rejects protocol-relative, backslash, and absolute-URI proxy targets and fails closed on nonce saturation', async () => {
    assert.equal(
      parseSafeOriginFormTarget('//127.0.0.1:9999/internal', 'http://origin.example'),
      null,
    );
    assert.equal(
      parseSafeOriginFormTarget('/safe\\segment', 'http://origin.example'),
      null,
    );
    assert.equal(
      parseSafeOriginFormTarget(
        'http://127.0.0.1:9999/internal',
        'http://origin.example',
      ),
      null,
    );
    assert.equal(
      parseSafeOriginFormTarget('/herbs/ginseng?lang=en', 'http://origin.example')?.href,
      'http://origin.example/herbs/ginseng?lang=en',
    );

    const capped = new AgentTollbooth({
      publicOrigin: 'https://capped.example.org',
      publisherName: 'Capped Demo',
      pricing: {
        network: 'eip155:8453',
        asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
        payTo: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
        amountAtomic: '2000',
        maxTimeoutSeconds: 60,
        receiptHmacSecret: DEMO_HMAC_SECRET,
      },
      catalog: [],
      monographs: [
        {
          id: 'm1',
          path: '/m1',
          title: 'M1',
          category: 'Test',
          summary: 'Test',
          markdownBody: 'Body',
        },
      ],
      maxTrackedNonces: 2,
    });
    const resource = 'https://capped.example.org/mcp#read_knowledge_monograph:m1';
    const callWithNonce = async (nonce: string) =>
      capped.handleEdge(
        new Request('https://capped.example.org/mcp', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'payment-signature': await createSignedX402PaymentHeader({
              payer: '0xBuyer',
              resource,
              amountAtomic: '2000',
              payTo: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
              network: 'eip155:8453',
              nonce,
              secret: DEMO_HMAC_SECRET,
            }),
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'read_knowledge_monograph', arguments: { id: 'm1' } },
          }),
        }),
      );

    assert.equal((await callWithNonce('n1'))?.status, 200);
    assert.equal((await callWithNonce('n2'))?.status, 200);
    assert.equal((await callWithNonce('n3'))?.status, 402);
    assert.equal((await callWithNonce('n1'))?.status, 402);
  });
});
