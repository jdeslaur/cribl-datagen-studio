/**
 * Locates the canonical exported corpus on disk, for Node-side consumers:
 * the test suites, and any CLI that generates in bulk.
 *
 * This is the workspace-root `corpus/` directory produced by
 * `npm run corpus` — NOT an app's `public/corpus`, which is a copy made by
 * `scripts/sync-corpus.mjs` for the browser to fetch over HTTP.
 *
 * Resolved from this file's own location rather than `process.cwd()`, so the
 * answer is the same whether the caller runs from the workspace root or from
 * inside a package. That distinction is why this module exists: five test
 * suites previously each hardcoded `join(process.cwd(), 'public', 'corpus')`,
 * which silently became wrong the moment the apps moved under `packages/`.
 *
 * NOT exported from the package barrel on purpose. It uses
 * `import.meta.dirname`, which is undefined in a browser bundle, so a barrel
 * export would drag a Node-only path into an app's build.
 */
import { resolve } from 'node:path'

/** Absolute path to the exported corpus directory (contains `index.json`, `mitre.json`, `v/`). */
export function corpusDir(): string {
  return process.env.CORPUS_JSON_DIR ?? resolve(import.meta.dirname, '..', '..', '..', 'corpus')
}
