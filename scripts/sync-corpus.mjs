/**
 * Copies the canonical exported corpus into every app's `public/` directory.
 *
 * The corpus is exported once, to `corpus/` at the workspace root, because it
 * is shared: more than one app generates parser-accurate events from it, and
 * exporting it per-app would mean running the Python exporter once per app over
 * the same ~68 MB input for byte-identical output.
 *
 * Vite serves `public/` verbatim and does not follow a symlink there reliably
 * across platforms, so this copies rather than links. The copies are build
 * inputs, not sources, and are gitignored.
 *
 * Run via `npm run corpus` (which exports first) or `npm run corpus:sync`
 * (which only re-copies an already-exported corpus).
 */
import { cpSync, existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const source = join(root, 'corpus')
const packagesDir = join(root, 'packages')

if (!existsSync(source)) {
  console.error(
    `No corpus at ${source}.\n` +
      'Export it first:  CORPUS_DIR=<path-to-definitions> npm run corpus',
  )
  process.exit(1)
}

// An app wants the corpus if it has a public/ directory. A package without one
// (the engine) is skipped rather than having a public/ invented for it.
const targets = readdirSync(packagesDir)
  .map((name) => join(packagesDir, name))
  .filter((dir) => statSync(dir).isDirectory())
  .filter((dir) => existsSync(join(dir, 'public')))

if (!targets.length) {
  console.warn('No packages with a public/ directory — nothing to sync.')
  process.exit(0)
}

for (const dir of targets) {
  const dest = join(dir, 'public', 'corpus')
  // Replace rather than merge: a stale vendor file from an earlier export with
  // a different corpus would otherwise survive and be served as current.
  rmSync(dest, { recursive: true, force: true })
  cpSync(source, dest, { recursive: true })
  const vendors = existsSync(join(dest, 'v')) ? readdirSync(join(dest, 'v')).length : 0
  console.log(`Synced corpus -> ${dest.replace(root + '/', '')} (${vendors} vendor files)`)
}
