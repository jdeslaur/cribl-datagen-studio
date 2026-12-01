/**
 * Build the SPA and emit the pack tarball.
 *
 *   <name>-<version>.tgz
 *   ├── package.json   minimal metadata
 *   ├── static/        contents of dist/ — the built SPA
 *   └── default/       contents of config/ — proxies.yml and friends
 *
 * The platform reads default/proxies.yml at install time and serves the SPA
 * from static/.
 */
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

const dist = join(root, 'dist')
if (!existsSync(dist)) {
  console.error('dist/ missing — run `npm run build` first.')
  process.exit(1)
}

// Each view depends on a different generated artifact. Checking only the
// index let a pack ship with Browse working and Attack Scenarios broken.
const required = [
  ['index.json', 'Browse and Reverse have no parser definitions'],
  ['mitre.json', 'Attack Scenarios has no technique mappings'],
]
const missing = required.filter(([f]) => !existsSync(join(dist, 'corpus', f)))
if (missing.length) {
  for (const [f, effect] of missing) console.error(`dist/corpus/${f} missing — ${effect}.`)
  console.error('Run `npm run corpus` then `npm run build` before packaging.')
  process.exit(1)
}

const stage = mkdtempSync(join(tmpdir(), 'pack-'))
try {
  mkdirSync(join(stage, 'static'), { recursive: true })
  mkdirSync(join(stage, 'default'), { recursive: true })

  cpSync(dist, join(stage, 'static'), { recursive: true })
  cpSync(join(root, 'config'), join(stage, 'default'), { recursive: true })

  writeFileSync(
    join(stage, 'package.json'),
    JSON.stringify(
      {
        name: pkg.name,
        version: pkg.version,
        description: pkg.description,
        license: pkg.license,
      },
      null,
      2,
    ) + '\n',
  )

  // The tarball is itself a distribution, so Apache-2.0 section 4(a)/(d)
  // requires the license text and the NOTICE to travel with it.
  const legal = ['LICENSE', 'NOTICE'].filter((f) => existsSync(join(root, f)))
  for (const f of legal) cpSync(join(root, f), join(stage, f))
  if (legal.length < 2) {
    console.warn(
      `warning: ${['LICENSE', 'NOTICE'].filter((f) => !legal.includes(f)).join(' and ')} ` +
        'missing — the pack will ship without required attribution.',
    )
  }

  const out = join(root, `${pkg.name}-${pkg.version}.tgz`)
  // -C so the archive contains package.json/static/default at the top level
  // rather than a wrapping directory.
  execFileSync('tar', ['-czf', out, '-C', stage, 'package.json', ...legal, 'static', 'default'], {
    stdio: 'inherit',
  })
  const kb = readFileSync(out).byteLength / 1024
  console.log(`packed ${out}  (${(kb / 1024).toFixed(1)} MB)`)
} finally {
  rmSync(stage, { recursive: true, force: true })
}
