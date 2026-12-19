import { type Server } from 'node:http';
import type { AgentTollbooth } from './index.js';
export declare const DEFAULT_MAX_PROXY_BODY_BYTES: number;
export interface NodeProxyHandle {
    readonly server: Server;
    readonly port: number;
    readonly url: string;
    close(): Promise<void>;
}
/**
 * Strictly validates that an HTTP request-target is an origin-form path
 * starting with a single `/` (rejecting `//host`, `/\host`, or absolute-URI
 * proxy targets so callers can never redirect the upstream origin).
 */
export declare function parseSafeOriginFormTarget(rawUrl: string | undefined, baseOrigin: string): URL | null;
/**
 * Starts a standalone Node HTTP reverse-proxy sidecar running AgentTollbooth
 * in front of any existing HTTP origin server.
 */
export declare function startTollboothNodeProxy(input: {
    readonly tollbooth: AgentTollbooth;
    readonly upstreamOrigin: string;
    readonly listenHost?: string;
    readonly listenPort?: number;
    readonly trustClientIpHeader?: string;
    readonly maxBodyBytes?: number;
}): Promise<NodeProxyHandle>;
