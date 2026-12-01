// The multiplayer room owns its engine in Docker. Upstream scene helpers
// (asset lookup and optional glossary requests) use the same local origin.
export const configuredAssetsBase = () => '/assets';
export const isStaticMode = () => false;
export const apiFetch: typeof fetch = (input, init) => fetch(input, init);
