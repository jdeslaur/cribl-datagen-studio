/**
 * Public surface of the shared generation engine.
 *
 * This package is consumed as TypeScript source (see `main` in package.json),
 * not as a build artifact — there is no compile step and no dist/. Each app's
 * Vite build transpiles it along with its own sources, and `tsc -b` type-checks
 * it through the apps' project references.
 *
 * Everything here is platform-agnostic: nothing in this package imports a
 * Cribl `window` global, a Capra component, or anything from an app. That is
 * what lets two apps share it. Keep it that way — if something needs
 * `CRIBL_API_URL` or a React import, it belongs in an app, not here.
 */

// Parser definitions and the generated-sample types
export * from './types'

// Regex handling: dialect normalization, AST -> concrete string, field values
export * from './regexDialect'
export * from './synth'
export * from './fieldValues'

// Assembly and verification
export * from './jsonTree'
export * from './generate'
export * from './parseConfig'

// Identities, attack chains, delivery
export * from './entities'
export * from './scenario'
export * from './scenarios'
export * from './compose'
export * from './transport'

// Behavioural baseline: the shared credential roster and the generator that
// gives it a learnable history. Browser-safe — no node imports here, unlike
// corpusDir.ts, which is deliberately absent from this barrel.
export * from './random'
export * from './roster'
export * from './baseline'
