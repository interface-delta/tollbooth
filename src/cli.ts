import fs from 'node:fs';
import { AgentTollbooth, type TollboothConfig } from './index.ts';
import {
  createMeAndQiTollbooth,
  startSimulatedMeAndQiOrigin,
} from './fixtures/meandqi.ts';
import { startTollboothNodeProxy } from './node-proxy.ts';

function printHelp() {
  console.log(`@interfacedelta/tollbooth v0.1.0 — Standalone Edge Scraper Shield & Metered MCP Server

Usage:
  tollbooth serve --config <file.json> --upstream <http://host:port> [--port <8787>] [--host <127.0.0.1>] [--ip-header <x-real-ip>]
  tollbooth demo [--port <8787>] [--host <127.0.0.1>] [--public-origin <https://demo.example.org>]
  tollbooth --help | --version
`);
}

export async function runCli(args: readonly string[]): Promise<number> {
  if (args.includes('--help') || args.includes('-h') || args.length === 0) {
    printHelp();
    return 0;
  }
  if (args.includes('--version') || args.includes('-v')) {
    console.log('0.1.0');
    return 0;
  }

  const cmd = args[0];
  const flag = (name: string, fallback?: string): string | undefined => {
    const idx = args.indexOf(name);
    return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : fallback;
  };

  if (cmd === 'demo') {
    const host = flag('--host', '127.0.0.1')!;
    const port = Number(flag('--port', '8787'));
    const origin = await startSimulatedMeAndQiOrigin();
    const publicOrigin =
      flag('--public-origin') ?? `http://${host}:${port}`;
    const tollbooth = createMeAndQiTollbooth(publicOrigin);
    const proxy = await startTollboothNodeProxy({
      tollbooth,
      upstreamOrigin: origin.url,
      listenHost: host,
      listenPort: port,
      trustClientIpHeader: flag('--ip-header', 'x-real-ip'),
    });
    console.log(
      JSON.stringify({
        event: 'tollbooth_demo_listening',
        proxyUrl: proxy.url,
        upstreamUrl: origin.url,
        mcpEndpoint: `${proxy.url}/mcp`,
        ardEndpoint: `${proxy.url}/.well-known/ard.json`,
      }),
    );
    await new Promise<void>((resolve) => {
      const stop = async () => {
        await proxy.close();
        await origin.close();
        resolve();
      };
      process.once('SIGINT', () => void stop());
      process.once('SIGTERM', () => void stop());
    });
    return 0;
  }

  if (cmd === 'serve') {
    const configPath = flag('--config');
    const upstream = flag('--upstream');
    if (!configPath || !upstream) {
      console.error('tollbooth serve requires --config <path> and --upstream <url>');
      return 2;
    }
    const host = flag('--host', '127.0.0.1')!;
    const port = Number(flag('--port', '8787'));
    const rawConfig = JSON.parse(
      fs.readFileSync(configPath, 'utf8'),
    ) as TollboothConfig;
    const tollbooth = new AgentTollbooth(rawConfig);
    const proxy = await startTollboothNodeProxy({
      tollbooth,
      upstreamOrigin: upstream,
      listenHost: host,
      listenPort: port,
      trustClientIpHeader: flag('--ip-header'),
    });
    console.log(
      JSON.stringify({
        event: 'tollbooth_proxy_listening',
        proxyUrl: proxy.url,
        upstreamOrigin: upstream,
        publicOrigin: rawConfig.publicOrigin,
      }),
    );
    await new Promise<void>((resolve) => {
      const stop = async () => {
        await proxy.close();
        resolve();
      };
      process.once('SIGINT', () => void stop());
      process.once('SIGTERM', () => void stop());
    });
    return 0;
  }

  console.error(`Unknown command: ${cmd}`);
  printHelp();
  return 2;
}
