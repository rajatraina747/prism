/// <reference types="vite/client" />

/** What this release ships, by where it's pinned: `npm:react`, `cargo:serde`,
 * `pin:DENO` (scripts/shipped.ts). */
declare const SHIPPED: { versions: Record<string, string>; mediaSources: string };
