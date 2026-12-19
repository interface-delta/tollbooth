export declare const TOLLBOOTH_MCP_PROTOCOL_VERSION: "2025-06-18";
export declare const TOLLBOOTH_SUPPORTED_MCP_VERSIONS: readonly ["2026-07-28", "2025-06-18", "2025-03-26", "2024-11-05"];
export interface StoreProduct {
    readonly sku: string;
    readonly name: string;
    readonly category: string;
    readonly summary: string;
    readonly priceCents: number;
    readonly currency: string;
    readonly inStock: boolean;
    readonly productUrl: string;
}
export interface KnowledgeMonograph {
    readonly id: string;
    readonly path: string;
    readonly title: string;
    readonly category: string;
    readonly summary: string;
    readonly markdownBody: string;
}
export interface X402PricingConfig {
    readonly network: string;
    readonly asset: string;
    readonly payTo: string;
    /** Atomic units per paid monograph call (e.g. "2000" = $0.002 USDC with 6 decimals). */
    readonly amountAtomic: string;
    readonly maxTimeoutSeconds?: number;
    /** Shared secret for built-in deterministic HMAC receipt verification in standalone/test mode. */
    readonly receiptHmacSecret?: string;
}
export interface IssuedAgentKeyConfig {
    readonly token: string;
    readonly label: string;
    readonly quotaCalls: number;
}
export interface PaymentVerificationInput {
    readonly signatureHeader: string;
    readonly resource: string;
    readonly pricing: X402PricingConfig;
}
export interface PaymentVerificationSuccess {
    readonly valid: true;
    readonly payer: string;
    readonly nonce: string;
    readonly amountAtomic: string;
}
export type PaymentVerificationResult = PaymentVerificationSuccess | {
    readonly valid: false;
    readonly reason: string;
};
export interface TollboothConfig {
    readonly publicOrigin: string;
    readonly publisherName: string;
    readonly governanceUrl?: string;
    readonly pricing: X402PricingConfig;
    readonly catalog: readonly StoreProduct[];
    readonly monographs: readonly KnowledgeMonograph[];
    readonly issuedKeys?: readonly IssuedAgentKeyConfig[];
    readonly verifyPayment?: (input: PaymentVerificationInput) => Promise<PaymentVerificationResult> | PaymentVerificationResult;
    readonly consumeAgentKey?: (input: {
        readonly token: string;
        readonly resource: string;
    }) => Promise<{
        readonly valid: boolean;
        readonly remainingQuota?: number;
    }> | {
        readonly valid: boolean;
        readonly remainingQuota?: number;
    };
    /** Behavioral circuit-breaker: distinct uncached HTML paths per window from one IP before 402 gate trips. */
    readonly maxUncachedHtmlPagesPerWindow?: number;
    readonly behavioralWindowMs?: number;
    readonly maxTrackedIps?: number;
    readonly maxTrackedNonces?: number;
}
export interface TollboothMetrics {
    originForwardedRequests: number;
    namedScraperIntercepts: number;
    behavioralSweepIntercepts: number;
    edgeGateBytesSent: number;
    mcpFreeToolCalls: number;
    mcpPaidChallengesIssued: number;
    mcpPaidMonographsServed: number;
    mcpKeyedMonographsServed: number;
    directCheckoutsCreated: number;
    atomicRevenueEarned: bigint;
}
export declare function isNamedHtmlScraper(userAgent: string | null): boolean;
/**
 * Mint a signed x402 payment payload header (`PAYMENT-SIGNATURE`) compatible
 * with the built-in standalone HMAC receipt verifier.
 */
export declare function createSignedX402PaymentHeader(input: {
    readonly payer: string;
    readonly resource: string;
    readonly amountAtomic: string;
    readonly payTo: string;
    readonly network: string;
    readonly nonce?: string;
    readonly issuedAtUnix?: number;
    readonly secret: string;
}): Promise<string>;
export declare class AgentTollbooth {
    private readonly config;
    private readonly origin;
    private readonly usedNonces;
    private readonly inFlightNonces;
    private readonly maxTrackedNonces;
    private readonly keyRemaining;
    private readonly ipStates;
    private readonly maxUncachedPages;
    private readonly windowMs;
    private readonly maxTrackedIps;
    readonly metrics: TollboothMetrics;
    constructor(config: TollboothConfig);
    /**
     * Primary Web-Standard middleware handler. If it returns a `Response`, serve
     * it directly from the edge; if it returns `null`, forward the request to the
     * publisher's existing HTML/store origin.
     */
    handleEdge(request: Request, options?: {
        readonly clientIp?: string;
        readonly now?: number;
    }): Promise<Response | null>;
    private checkBehavioralHtmlSweep;
    private x402ChallengeObject;
    private buildHtmlGate402Response;
    buildServerCard(): {
        $schema: string;
        name: string;
        title: string;
        description: string;
        version: string;
        websiteUrl: string;
        remotes: {
            type: string;
            url: string;
            supportedProtocolVersions: string[];
        }[];
    };
    buildArdManifest(): {
        entries: {
            identifier: string;
            displayName: string;
            type: string;
            url: string;
            description: string;
            capabilities: string[];
            version: string;
            'x-payment-methods': {
                protocols: string[];
                network: string;
                settlementBeforeAccess: boolean;
            };
        }[];
        governanceUri?: string | undefined;
        specVersion: string;
        host: {
            displayName: string;
            documentationUrl: string;
        };
    };
    buildLlmsTxt(): string;
    private mcpToolDefinitions;
    private handleMcp;
    private executeToolCall;
    private monographSuccessResponse;
    private verifyX402Signature;
    private jsonResponse;
    private textResponse;
}
