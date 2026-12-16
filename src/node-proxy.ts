import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import type { AgentTollbooth } from './index.ts';

export const DEFAULT_MAX_PROXY_BODY_BYTES = 64 * 1024;

export interface NodeProxyHandle {
  readonly server: Server;
  readonly port: number;
  readonly url: string;
  close(): Promise<void>;
}

class PayloadTooLargeError extends Error {}

async function readIncomingBody(
  req: IncomingMessage,
  maxBytes: number,
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new PayloadTooLargeError('Request body exceeds limit.');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

/**
 * Strictly validates that an HTTP request-target is an origin-form path
 * starting with a single `/` (rejecting `//host`, `/\host`, or absolute-URI
 * proxy targets so callers can never redirect the upstream origin).
 */
export function parseSafeOriginFormTarget(
  rawUrl: string | undefined,
  baseOrigin: string,
): URL | null {
  const raw = rawUrl ?? '/';
  if (!raw.startsWith('/') || raw.startsWith('//') || /[\r\n\0\\]/.test(raw)) {
    return null;
  }
  try {
    const base = new URL(baseOrigin);
    const parsed = new URL(raw, base.origin);
    if (parsed.origin !== base.origin) return null;
    const target = new URL(base.origin);
    target.pathname = parsed.pathname;
    target.search = parsed.search;
    return target;
  } catch {
    return null;
  }
}

function forwardToUpstream(
  req: IncomingMessage,
  body: Buffer,
  safeUpstreamTarget: URL,
  res: ServerResponse,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const outgoingHeaders: Record<string, string | string[]> = {};
    for (const [key, value] of Object.entries(req.headers)) {
      if (value !== undefined && key.toLowerCase() !== 'host') {
        outgoingHeaders[key] = value;
      }
    }
    outgoingHeaders.host = safeUpstreamTarget.host;
    const proxyReq = httpRequest(
      safeUpstreamTarget,
      {
        method: req.method ?? 'GET',
        headers: outgoingHeaders,
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
        proxyRes.pipe(res);
        proxyRes.on('end', () => resolve());
      },
    );
    proxyReq.on('error', reject);
    if (body.length > 0) proxyReq.write(body);
    proxyReq.end();
  });
}

/**
 * Starts a standalone Node HTTP reverse-proxy sidecar running AgentTollbooth
 * in front of any existing HTTP origin server.
 */
export async function startTollboothNodeProxy(input: {
  readonly tollbooth: AgentTollbooth;
  readonly upstreamOrigin: string;
  readonly listenHost?: string;
  readonly listenPort?: number;
  readonly trustClientIpHeader?: string;
  readonly maxBodyBytes?: number;
}): Promise<NodeProxyHandle> {
  const upstream = new URL(input.upstreamOrigin);
  const host = input.listenHost ?? '127.0.0.1';
  const port = input.listenPort ?? 0;
  const maxBodyBytes = input.maxBodyBytes ?? DEFAULT_MAX_PROXY_BODY_BYTES;

  const server = createServer(async (req, res) => {
    try {
      const safeUpstreamTarget = parseSafeOriginFormTarget(
        req.url,
        upstream.origin,
      );
      const safeEdgeTarget = parseSafeOriginFormTarget(
        req.url,
        `http://${host}:${port || 80}`,
      );
      if (!safeUpstreamTarget || !safeEdgeTarget) {
        res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Invalid request target.\n');
        return;
      }

      const body = await readIncomingBody(req, maxBodyBytes);
      const method = (req.method ?? 'GET').toUpperCase();
      const reqHeaders = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (typeof value === 'string') reqHeaders.set(key, value);
        else if (Array.isArray(value)) reqHeaders.set(key, value.join(', '));
      }

      const webReq = new Request(safeEdgeTarget.href, {
        method,
        headers: reqHeaders,
        body:
          method === 'GET' || method === 'HEAD' || body.length === 0
            ? undefined
            : new Uint8Array(body),
      });

      const headerIp = input.trustClientIpHeader
        ? reqHeaders.get(input.trustClientIpHeader)?.trim()
        : undefined;
      const clientIp = headerIp || req.socket.remoteAddress || '127.0.0.1';

      const edgeDecision = await input.tollbooth.handleEdge(webReq, {
        clientIp,
      });
      if (edgeDecision) {
        const outHeaders: Record<string, string> = {};
        edgeDecision.headers.forEach((value, key) => {
          outHeaders[key] = value;
        });
        const payload = Buffer.from(await edgeDecision.arrayBuffer());
        outHeaders['content-length'] = String(payload.length);
        res.writeHead(edgeDecision.status, outHeaders);
        res.end(method === 'HEAD' ? undefined : payload);
        return;
      }

      await forwardToUpstream(req, body, safeUpstreamTarget, res);
    } catch (error) {
      if (error instanceof PayloadTooLargeError) {
        if (!res.headersSent) {
          res.writeHead(413, { 'content-type': 'text/plain; charset=utf-8' });
        }
        res.end('Request body exceeds limit.\n');
        return;
      }
      if (!res.headersSent) {
        res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
      }
      res.end('Upstream proxy error.\n');
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve());
  });

  const assignedPort = (server.address() as AddressInfo).port;
  return {
    server,
    port: assignedPort,
    url: `http://${host}:${assignedPort}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
