import { createSignedX402PaymentHeader } from '../../dist/index.js';
import {
  createMeAndQiTollbooth,
  DEMO_HMAC_SECRET,
  startSimulatedMeAndQiOrigin,
} from '../../dist/fixtures/meandqi.js';
import { startTollboothNodeProxy } from '../../dist/node-proxy.js';

const verify = process.argv.includes('--verify');
const origin = await startSimulatedMeAndQiOrigin();
try {
  const tollbooth = createMeAndQiTollbooth('https://meandqi.example.org');
  const proxy = await startTollboothNodeProxy({
    tollbooth,
    upstreamOrigin: origin.url,
    trustClientIpHeader: 'x-real-ip',
  });
  try {
    let blocked = 0;
    for (let i = 0; i < 100; i += 1) {
      const res = await fetch(`${proxy.url}/herb-database/page-${i}`, {
        headers: {
          'user-agent': i % 5 === 0 ? 'Meta-ExternalFetcher/1.1' : 'Mozilla/5.0 Google-Lens',
          'x-real-ip': '66.249.79.20',
        },
      });
      await res.arrayBuffer();
      if (res.status === 402) blocked += 1;
    }
    const sig = await createSignedX402PaymentHeader({
      payer: '0xAgentBuyer',
      resource: 'https://meandqi.example.org/mcp#read_knowledge_monograph:acupuncture-for-migraines',
      amountAtomic: '2000',
      payTo: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
      network: 'eip155:8453',
      secret: DEMO_HMAC_SECRET,
    });
    const paid = await fetch(`${proxy.url}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'payment-signature': sig },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'read_knowledge_monograph', arguments: { id: 'acupuncture-for-migraines' } },
      }),
    });
    const report = {
      blockedScraperRequests: blocked,
      originHtmlRendersDuringStorm: origin.stats.fullHtmlRenders,
      paidMonographStatus: paid.status,
      atomicUsdcEarned: tollbooth.metrics.atomicRevenueEarned.toString(),
    };
    console.log(JSON.stringify(report, null, 2));
    if (verify && (blocked !== 100 || origin.stats.fullHtmlRenders !== 0 || paid.status !== 200)) {
      process.exit(1);
    }
  } finally {
    await proxy.close();
  }
} finally {
  await origin.close();
}
