/**
 * Lambda node runtime used when the region-info `LATEST_NODE_RUNTIME` fact is
 * unknown for a region.
 *
 * Leaf module (no imports) so both `compute/runtime.ts` and
 * `custom-resource-provider-runtime.ts` can share it without import cycles.
 *
 * @internal
 */
export const LATEST_NODE_RUNTIME_FALLBACK = "nodejs24.x";
