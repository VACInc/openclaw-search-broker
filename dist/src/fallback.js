import { preferPaidProviderSiblings } from "./provider-discovery.js";
/** A second wave is opt-in and never broadens an explicit route. */
export function recoveryProviders(request, config, available, attempted) {
    if (request.providers?.length || request.mode || request.intent || !config.fallbackProviders?.length) {
        return [];
    }
    const blocked = new Set([
        ...attempted.map(provider => provider.id),
        ...(config.excludeProviders ?? []).map(id => id.trim().toLowerCase()),
    ]);
    const ids = new Set(config.fallbackProviders.map(id => id.trim().toLowerCase()));
    const eligible = available.filter(provider => provider.configured && ids.has(provider.id) && !blocked.has(provider.id));
    return preferPaidProviderSiblings(eligible);
}
