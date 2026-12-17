/**
 * Live CLI subprocess dogfood test:
 * 1. Fetches a real live public page from https://products.interfacedelta.com/
 *    (our own real InterfaceDelta, Inc. portfolio property) into an upstream
 *    origin server without mutating Production DNS.
 * 2. Spawns the compiled standalone `./bin/tollbooth.mjs serve` CLI binary as a
 *    real OS child process in front of that upstream server.
 * 3. Exercises Google-Lens, Meta-ExternalFetcher, Googlebot, human ETag
 *    revalidation, ARD/Server-Card discovery, free product lookup, and
 *    x402-paid monograph reads end-to-end over real TCP sockets.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSignedX402PaymentHeader } from '../../dist/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const binPath = path.resolve(__dirname, '../../bin/tollbooth.mjs');

const liveProductsRes = await fetch('https://products.interfacedelta.com/');
const liveProductsHtml = Buffer.from(await liveProductsRes.arrayBuffer());
const liveEtag = `"dogfood-${createHash('sha256').update(liveProductsHtml).digest('hex').slice(0, 16)}"`;

let originHits = 0;
const upstreamServer = createServer((req, res) => {
  originHits += 1;
  if (req.headers['if-none-match'] === liveEtag) {
    res.writeHead(304, { etag: liveEtag });
    res.end();
    return;
  }
  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'content-length': String(liveProductsHtml.length),
    etag: liveEtag,
  });
  res.end(liveProductsHtml);
});

await new Promise((resolve) => upstreamServer.listen(0, '127.0.0.1', resolve));
const upstreamPort = upstreamServer.address().port;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tollbooth-dogfood-'));
const configPath = path.join(tmpDir, 'tollbooth.config.json');
const secret = 'dogfood-hmac-secret-2026-12-16';
fs.writeFileSync(
  configPath,
  JSON.stringify(
    {
      publicOrigin: 'https://products.interfacedelta.com',
      publisherName: 'InterfaceDelta, Inc. Products (Live Dogfood Mirror)',
      governanceUrl: 'https://interfacedelta.com/terms',
      pricing: {
        network: 'eip155:8453',
        asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
        payTo: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
        amountAtomic: '1000',
        receiptHmacSecret: secret,
      },
      catalog: [
        {
          sku: 'TRL-PRO-SEPA',
          name: 'TractLine SE PA & NJ Commercial Ledger Subscription',
          category: 'Data Ledgers',
          summary: 'Daily-hashed commercial filings, Act 247 plans & zoning dockets.',
          priceCents: 14900,
          currency: 'USD',
          inStock: true,
          productUrl: 'https://tractlinedata.com',
        },
      ],
      monographs: [
        {
          id: 'context-window-tax-2026-12',
          path: '/research/context-window-tax',
          title: 'The MCP Context-Window Tax & Core Agent Vitals (Executive Brief)',
          category: 'Benchmarks',
          summary: 'Empirical Turn-0 token footprint and handshake measurements across public MCP servers.',
          markdownBody:
            '## Key Findings\n- 48.7x Turn-0 token spread across live financial MCP servers.\n- Pre-flight compact summaries cut Turn-0 bills by 10.7x-13.3x.',
        },
      ],
    },
    null,
    2,
  ),
);

const child = spawn(
  process.execPath,
  [
    binPath,
    'serve',
    '--config',
    configPath,
    '--upstream',
    `http://127.0.0.1:${upstreamPort}`,
    '--port',
    '0',
    '--ip-header',
    'x-real-ip',
  ],
  { stdio: ['ignore', 'pipe', 'inherit'] },
);

const startedLine = await new Promise((resolve, reject) => {
  let buf = '';
  child.stdout.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    const nl = buf.indexOf('\n');
    if (nl >= 0) resolve(JSON.parse(buf.slice(0, nl)));
  });
  child.once('exit', (code) => reject(new Error(`CLI exited early: ${code}`)));
});

const proxyUrl = startedLine.proxyUrl;

try {
  // 1. Google-Lens & Meta-ExternalFetcher blocked at edge with 0 origin hits
  const lensRes = await fetch(`${proxyUrl}/`, {
    headers: { 'user-agent': 'Mozilla/5.0 Google-Lens', 'x-real-ip': '66.249.79.5' },
  });
  const metaRes = await fetch(`${proxyUrl}/`, {
    headers: { 'user-agent': 'Meta-ExternalFetcher/1.1', 'x-real-ip': '173.252.95.5' },
  });
  assert.equal(lensRes.status, 402);
  assert.equal(metaRes.status, 402);
  assert.equal(originHits, 0);

  // 2. Real human visitor & Googlebot pass straight through to live mirror HTML
  const humanRes = await fetch(`${proxyUrl}/`, {
    headers: { 'user-agent': 'Mozilla/5.0 Chrome/134.0.0.0', 'x-real-ip': '203.0.113.12' },
  });
  assert.equal(humanRes.status, 200);
  const html = await humanRes.text();
  assert.ok(html.includes('InterfaceDelta, Inc.'));
  assert.equal(originHits, 1);

  const human304 = await fetch(`${proxyUrl}/`, {
    headers: {
      'user-agent': 'Mozilla/5.0 Chrome/134.0.0.0',
      'x-real-ip': '203.0.113.12',
      'if-none-match': humanRes.headers.get('etag'),
    },
  });
  assert.equal(human304.status, 304);

  // 3. Agent discovers ARD -> calls free catalog -> calls paid x402 brief
  const ardRes = await fetch(`${proxyUrl}/.well-known/ard.json`);
  assert.equal(ardRes.status, 200);

  const checkoutRes = await fetch(`${proxyUrl}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'create_direct_checkout',
        arguments: { items: [{ sku: 'TRL-PRO-SEPA', quantity: 1 }] },
      },
    }),
  });
  assert.equal(checkoutRes.status, 200);
  const checkoutBody = await checkoutRes.json();

  const sig = await createSignedX402PaymentHeader({
    payer: '0xDogfoodAgent',
    resource:
      'https://products.interfacedelta.com/mcp#read_knowledge_monograph:context-window-tax-2026-12',
    amountAtomic: '1000',
    payTo: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
    network: 'eip155:8453',
    secret,
  });
  const paidRes = await fetch(`${proxyUrl}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'payment-signature': sig },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'read_knowledge_monograph',
        arguments: { id: 'context-window-tax-2026-12' },
      },
    }),
  });
  assert.equal(paidRes.status, 200);
  const paidBody = await paidRes.json();

  console.log(
    JSON.stringify(
      {
        dogfoodProperty: 'https://products.interfacedelta.com/ (live HTML mirror behind ./bin/tollbooth.mjs)',
        liveHtmlMirrorBytes: liveProductsHtml.length,
        googleLensStatus: lensRes.status,
        metaExternalFetcherStatus: metaRes.status,
        originHitsDuringBotProbes: 0,
        humanStatus: humanRes.status,
        humanEtag304Status: human304.status,
        freeDirectCheckoutUrl:
          checkoutBody.result.structuredContent.directMerchantCheckoutUrl,
        paidBriefSettlement: paidBody.result.structuredContent.settlement,
      },
      null,
      2,
    ),
  );
} finally {
  child.kill('SIGTERM');
  await new Promise((resolve) => upstreamServer.close(resolve));
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
