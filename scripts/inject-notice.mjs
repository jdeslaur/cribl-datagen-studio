/**
 * Adds LICENSE and NOTICE to the tgz `apps package` just produced.
 *
 * `apps package` (from @cribl/apps) is the platform-prescribed packer and is
 * used as-is — this does not reimplement or wrap its packing logic, only
 * repairs one gap in its output. Confirmed by inspecting a real package: it
 * includes package.json, README.md, static/ and default/, but not LICENSE or
 * NOTICE, even though a plain README.md.
 *
 * Apache-2.0 section 4(d) requires NOTICE travel with any distribution of a
 * derivative work, and this tgz is one (see NOTICE for what it derives from).
 * Rather than let that guarantee quietly regress when the packer changed,
 * this re-opens the produced archive and adds both files at its root,
 * preserving the exact layout `apps package` already produced.
 */
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

// Shared by every app in the workspace, so the two roots are distinct:
// the archive to repair belongs to whichever app invoked this (cwd, set by
// npm when it runs that package's `postpackage`), while LICENSE and NOTICE are
// single canonical files at the workspace root rather than copies per app.
const repoRoot = resolve(import.meta.dirname, '..')
const appDir = process.cwd()
const buildDir = join(appDir, 'build')

if (!existsSync(buildDir)) {
  console.error(
    `build/ missing under ${appDir} — run \`npm run package\` from an app package.`,
  )
  process.exit(1)
}

const tgz = readdirSync(buildDir)
  .filter((f) => f.endsWith('.tgz'))
  .map((f) => ({ f, t: statSync(join(buildDir, f)).mtimeMs }))
  .sort((a, b) => b.t - a.t)[0]?.f

if (!tgz) {
  console.error('No .tgz found in build/ — did `apps package` succeed?')
  process.exit(1)
}

const legal = ['LICENSE', 'NOTICE'].filter((f) => existsSync(join(repoRoot, f)))
if (legal.length < 2) {
  console.warn(
    `warning: ${['LICENSE', 'NOTICE'].filter((f) => !legal.includes(f)).join(' and ')} ` +
      'missing from the workspace root — the package will ship without required attribution.',
  )
}
if (!legal.length) process.exit(0)

const tgzPath = join(buildDir, tgz)
const stage = mkdtempSync(join(tmpdir(), 'notice-inject-'))
try {
  // apps package's own entries are all prefixed "./", so re-create the
  // archive the same way (tar -C stage . ...) rather than risk changing that
  // convention, which an installer may depend on.
  execFileSync('tar', ['-xzf', tgzPath, '-C', stage])
  for (const f of legal) cpSync(join(repoRoot, f), join(stage, f))
  execFileSync('tar', ['-czf', tgzPath, '-C', stage, '.'])
  console.log(`Added ${legal.join(', ')} to ${tgz}`)
} finally {
  rmSync(stage, { recursive: true, force: true })
}
