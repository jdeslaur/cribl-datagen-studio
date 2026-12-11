/**
 * Emits a behavioural baseline as a Cribl Datagen sample file.
 *
 * This is the bulk/offline half of the baseline work. It belongs on Node
 * rather than in the browser for a plain reason: a believable baseline spans
 * weeks and runs to hundreds of thousands of events, which is not a workload
 * to hand a sandboxed iframe. The app's job is to configure and preview; this
 * is what produces the artifact a Datagen source loops.
 *
 * It runs over the **TypeScript** engine rather than the Python one in
 * `tools/`, because the entity model and the roster only exist here. Porting
 * them to Python would mean two implementations of the profile logic to keep
 * in sync, on top of the generation parity `corpus.test.ts` already pins.
 *
 * Usage:
 *   npm run baseline -- --find okta
 *   npm run baseline -- --parser okta-authentication-successful --days 14
 *   npm run baseline -- --parser <name> --seed demo-1 --events-per-day 60
 */
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { corpusDir } from '../packages/engine/src/corpusDir'
import { buildLine, EXTENSION } from '../packages/engine/src/generate'
import { createContext, entityReport } from '../packages/engine/src/entities'
import { baselineEntities, baselineSummary, planBaseline } from '../packages/engine/src/baseline'
import { ROSTER } from '../packages/engine/src/roster'
import type { ParserDef } from '../packages/engine/src/types'

function arg(name: string, fallback?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}

function loadCorpus(): ParserDef[] {
  const dir = join(corpusDir(), 'v')
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    console.error(
      `No corpus at ${dir}.\n` +
        'Export it first:  CORPUS_DIR=<path-to-definitions> npm run corpus',
    )
    process.exit(1)
  }
  const out: ParserDef[] = []
  for (const f of names) {
    if (f.endsWith('.json')) out.push(...(JSON.parse(readFileSync(join(dir, f), 'utf8')) as ParserDef[]))
  }
  return out
}

const defs = loadCorpus()

// --- search mode -----------------------------------------------------------

const query = arg('find')
if (query) {
  const q = query.toLowerCase()
  const hits = defs.filter((d) =>
    [d.name, d.vendor, d.product, d.dataType].some((s) => s?.toLowerCase().includes(q)),
  )
  console.log(`${hits.length} parser(s) matching "${query}":\n`)
  for (const d of hits.slice(0, 40)) {
    console.log(`  ${d.name.padEnd(44)} ${d.vendor} / ${d.product}  (${d.dataType})`)
  }
  if (hits.length > 40) console.log(`  … and ${hits.length - 40} more`)
  process.exit(0)
}

// --- generate --------------------------------------------------------------

const parserName = arg('parser')
if (!parserName) {
  console.error(
    'Specify a parser to render the baseline as:\n' +
      '  npm run baseline -- --find <text>        search the catalogue\n' +
      '  npm run baseline -- --parser <name>      generate\n\n' +
      'Options: --days N  --until ISO  --seed S  --events-per-day N  --rarity F  --out DIR',
  )
  process.exit(1)
}

const def = defs.find((d) => d.name === parserName)
if (!def) {
  console.error(`No parser named "${parserName}". Try:  npm run baseline -- --find ${parserName}`)
  process.exit(1)
}

const days = Number(arg('days', '14'))
const until = arg('until') ? Date.parse(arg('until')!) : Date.now()
if (Number.isNaN(until)) {
  console.error(`--until is not a parseable date: ${arg('until')}`)
  process.exit(1)
}
const seed = arg('seed', 'baseline')!
const eventsPerDay = Number(arg('events-per-day', '40'))
const rarity = Number(arg('rarity', '0.02'))
const outDir = arg('out', 'baseline')!

const fromMs = until - days * 86_400_000

console.log(
  `Baseline for ${ROSTER.length} identities over ${days}d ` +
    `(${new Date(fromMs).toISOString().slice(0, 16)} → ${new Date(until).toISOString().slice(0, 16)})\n` +
    `  parser ${def.name}  ·  ${def.vendor} / ${def.product}  ·  seed "${seed}"\n`,
)

const events = planBaseline({ seed, fromMs, toMs: until, eventsPerDay, rarity })
const summary = baselineSummary(events)

// Render each event through the parser, pinning the identity and the instant.
// Verification is reported rather than assumed: a pinned value is only a
// *preferred* candidate and is still gated by the field's own regex, so some
// roles legitimately fail to land on some parsers.
const lines: string[] = []
let condOk = 0
let coverage = 0
// Per-role tallies from entityReport(), NOT from Evaluation.pinned — those are
// two different things. `Evaluation.pinned` is values pinned by the parser's
// own Conditions; entity pinning outcomes live on the context the generator
// mutates as it runs. Conflating them reported "0 pinned per event" while the
// roster identities were in fact landing in every line.
const landed = new Map<string, number>()
const rejected = new Map<string, number>()
const unapplied = new Map<string, number>()
const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1)

for (let i = 0; i < events.length; i++) {
  const ev = events[i]
  const ctx = createContext(baselineEntities(ev), { atMs: ev.atMs })
  const res = buildLine(def, i, ctx)
  lines.push(res.line)
  if (!res.missingConditions.length) condOk++
  if (res.nFields) coverage += res.nMatched / res.nFields

  const rep = entityReport(ctx)
  for (const r of rep.landed) bump(landed, r)
  for (const r of rep.rejected) bump(rejected, r)
  for (const r of rep.unapplied) bump(unapplied, r)
}

const ext = EXTENSION[lines.length ? buildLine(def, 0).format : 'raw'] ?? '.log'
mkdirSync(outDir, { recursive: true })
const outFile = join(outDir, `${def.name}.baseline${ext}`)
writeFileSync(outFile, lines.join('\n') + '\n')

const pct = (n: number) => `${(n * 100).toFixed(1)}%`

console.log(`  events                ${summary.events.toLocaleString()}`)
console.log(`  sessions              ${summary.sessions.toLocaleString()}`)
console.log(`  identities            ${summary.identities}`)
console.log(`  inside work hours     ${pct(summary.inWorkHours)}`)
console.log(`  gap variability (CV)  ${summary.gapCv.toFixed(2)}   (>1 = clustered, 0 = metronome)`)
console.log(
  `  rare-but-legitimate   ${summary.rare} (${pct(summary.rare / Math.max(1, summary.events))})` +
    `  off-hours ${summary.rareByKind['off-hours']}` +
    ` · unfamiliar-host ${summary.rareByKind['unfamiliar-host']}` +
    ` · foreign-subnet ${summary.rareByKind['foreign-subnet']}`,
)
console.log()
console.log(`  conditions satisfied  ${pct(condOk / Math.max(1, events.length))}`)
console.log(`  mean field coverage   ${pct(coverage / Math.max(1, events.length))}`)
console.log()
// Reported per role, and "unapplied" kept separate from "rejected": a role
// this parser simply never captures is not the same failure as one whose value
// the field regex refused, and collapsing them would hide which.
console.log('  identity pinning, per role (share of events)')
const roles = [...new Set([...landed.keys(), ...rejected.keys(), ...unapplied.keys()])].sort()
for (const r of roles) {
  const n = events.length || 1
  console.log(
    `    ${r.padEnd(12)} landed ${pct((landed.get(r) ?? 0) / n).padStart(6)}` +
      `  rejected ${pct((rejected.get(r) ?? 0) / n).padStart(6)}` +
      `  never captured by this parser ${pct((unapplied.get(r) ?? 0) / n).padStart(6)}`,
  )
}
console.log()
console.log('  busiest identities')
for (const u of summary.perUser.slice(0, 5)) {
  console.log(
    `    ${u.user.padEnd(12)} ${String(u.events).padStart(6)} events` +
      `  ${pct(u.hostShare)} on ${u.topHost.split('.')[0]}`,
  )
}
console.log(`\nWrote ${outFile} (${lines.length.toLocaleString()} lines)`)
