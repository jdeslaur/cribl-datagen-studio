/**
 * Parity check: run the TypeScript engine over the whole exported corpus and
 * compare the aggregate numbers against the verified Python baseline.
 *
 * Python baseline (tools/reverse_log.py --corpus):
 *   conditions satisfied 98.5% | mean coverage 89.9% | median 100%
 *   100% coverage 55.6%        | JSON well-formed 85.0%
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildLine } from './generate'
import type { ParserDef } from './types'

/**
 * The canonical exported corpus at the workspace root — NOT an app's
 * `public/corpus`, which is a synced copy. Resolved from this file's own
 * location rather than `process.cwd()`, so the suite gives the same answer
 * whether vitest runs from the workspace root or from inside a package.
 *
 * `CORPUS_JSON_DIR` overrides it, for running the parity check against a
 * corpus exported somewhere else.
 */
const CORPUS =
  process.env.CORPUS_JSON_DIR ?? resolve(import.meta.dirname, '..', '..', '..', 'corpus')

function loadAll(): ParserDef[] {
  const dir = join(CORPUS, 'v')
  const out: ParserDef[] = []
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.json')) continue
    out.push(...(JSON.parse(readFileSync(join(dir, f), 'utf8')) as ParserDef[]))
  }
  return out
}

describe('engine parity with the Python baseline', () => {
  it('reproduces the aggregate verification numbers', () => {
    const defs = loadAll()
    expect(defs.length).toBeGreaterThan(6000)

    let condOk = 0
    let fully = 0
    let jsonChecked = 0
    let jsonOk = 0
    const coverage: number[] = []
    const errors: string[] = []

    for (const def of defs) {
      let res
      try {
        res = buildLine(def)
      } catch (e) {
        if (errors.length < 5) errors.push(`${def.name}: ${(e as Error).message}`)
        continue
      }
      if (res.missingConditions.length === 0) condOk++
      if (res.nFields) {
        const pct = res.nMatched / res.nFields
        coverage.push(pct)
        if (pct === 1) fully++
      }
      if (res.jsonValid !== null) {
        jsonChecked++
        if (res.jsonValid) jsonOk++
      }
    }

    coverage.sort((a, b) => a - b)
    const mean = coverage.reduce((a, b) => a + b, 0) / coverage.length
    const median = coverage[Math.floor(coverage.length / 2)]
    const stats = {
      parsers: defs.length,
      conditionsPct: (100 * condOk) / defs.length,
      meanCoveragePct: 100 * mean,
      medianCoveragePct: 100 * median,
      fullCoveragePct: (100 * fully) / defs.length,
      jsonOkPct: (100 * jsonOk) / Math.max(jsonChecked, 1),
      hardErrors: errors.length,
    }
    // Written to disk as well as logged: vitest suppresses console output in
    // its default reporter, and these numbers are the point of the test.
    writeFileSync('/tmp/engine-parity.json', JSON.stringify({ ...stats, errors }, null, 2))
    console.log(JSON.stringify(stats, null, 2))

    // Bands, not exact equality: the regex dialects differ slightly (inline
    // (?i) is hoisted to a whole-pattern flag in JS), so a few points of drift
    // is expected and acceptable. A large gap means the port is wrong.
    expect(stats.hardErrors).toBe(0)
    expect(stats.conditionsPct).toBeGreaterThan(95)
    expect(stats.meanCoveragePct).toBeGreaterThan(85)
    expect(stats.medianCoveragePct).toBe(100)
    expect(stats.jsonOkPct).toBeGreaterThan(80)
  }, 600_000)
})
