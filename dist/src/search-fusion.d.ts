import type { FusionSearchPayload, ProviderSelectionRequest, RuntimeWebSearchProvider, SearchRuntime } from "./types.js";
import { type PageReaderDeps } from "./page-reader.js";
export declare function isHardProviderFailure(message: string | undefined): boolean;
export declare function resetProviderHealthForTests(): void;
export declare function getProviderHealthSnapshot(nowMs?: number): Record<string, {
    consecutiveFailures: number;
    open: boolean;
    openForMs: number;
    openCount: number;
    lastError?: string;
}>;
/** Prefer the async listing (OpenClaw 2026.10+); the sync one is removed in January 2027. */
export declare function listRuntimeWebSearchProviders(runtime: SearchRuntime, config: unknown): Promise<RuntimeWebSearchProvider[]>;
export declare function runSearchFusion(params: {
    runtime: SearchRuntime;
    config: unknown;
    contextConfig?: unknown;
    pluginConfig: unknown;
    request: ProviderSelectionRequest;
    signal?: AbortSignal;
    agentDir?: string;
    runtimeMetadata?: unknown;
    searchConfig?: Record<string, unknown>;
    /** Test seam for the readPages step. */
    pageReaderDeps?: PageReaderDeps;
}): Promise<FusionSearchPayload>;
/**
 * Model-visible subset of a fusion payload: what an agent reads to answer.
 * Ranking internals, per-provider runs and the evidence table stay in tool details.
 */
export declare function compactSearchPayload(payload: FusionSearchPayload): {
    query: string;
    providersSucceeded: string[];
    providersFailed: {
        provider: string;
        error: string;
    }[];
    answers: {
        provider: string;
        answer: string;
        truncated?: boolean | undefined;
        citations: string[];
    }[];
    results: {
        title: string;
        url: string;
        snippet?: string | undefined;
        truncated?: boolean | undefined;
        providers: string[];
    }[];
    externalContent: {
        untrusted: true;
        source: "web_search";
        provider: "search-fusion";
        aggregated: true;
    };
};
export declare function renderFusionSummary(payload: FusionSearchPayload, includeFailures?: boolean): string;
