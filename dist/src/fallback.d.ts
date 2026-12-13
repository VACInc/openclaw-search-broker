import type { ProviderSelectionRequest, ResolvedProvider, SearchFusionConfig } from "./types.js";
/** A second wave is opt-in and never broadens an explicit route. */
export declare function recoveryProviders(request: ProviderSelectionRequest, config: SearchFusionConfig, available: ResolvedProvider[], attempted: ResolvedProvider[]): ResolvedProvider[];
