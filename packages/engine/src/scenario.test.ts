import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { corpusDir } from './corpusDir'
import { describe, expect, it } from 'vitest'
import { orderedEvents, runScenario, type MitreIndex } from './scenario'
import { verifyLine } from './generate'
import { defaultEntities } from './entities'
import { SCENARIOS } from './scenarios'
import type { ParserDef } from './types'

const CORPUS = corpusDir()

const mitre = JSON.parse(readFileSync(join(CORPUS, 'mitre.json'), 'utf8')) as MitreIndex

const byName = new Map<string, ParserDef>()
for (const f of readdirSync(join(CORPUS, 'v'))) {
  if (!f.endsWith('.json')) continue
  for (const d of JSON.parse(readFileSync(join(CORPUS, 'v', f), 'utf8')) as ParserDef[]) {
    byName.set(d.name, d)
  }
}
const lookup = (n: string) => byName.get(n)

const ANCHOR = Date.UTC(2031, 2, 14, 10, 0, 0)

describe('scenario runner', () => {
  it('resolves every step of every authored scenario', () => {
    const problems: string[] = []
    for (const s of SCENARIOS) {
      const run = runScenario(s, mitre, lookup, defaultEntities(), ANCHOR)
      for (const e of run.events) {
        if (e.unresolved) problems.push(`${s.id} / ${e.step.technique} ${e.step.category}: ${e.unresolved}`)
      }
    }
    expect(problems).toEqual([])
  })

  it('reuses one product per category, so the estate stays coherent', () => {
    for (const s of SCENARIOS) {
      const run = runScenario(s, mitre, lookup, defaultEntities(), ANCHOR)
      const seen = new Map<string, string>()
      for (const e of run.events) {
        if (!e.def || e.category === 'other') continue
        const prior = seen.get(e.category)
        if (prior) {
          // Two endpoint steps must come from the same EDR, not two of them.
          expect(e.product, `${s.id} category ${e.category}`).toBe(prior)
        } else {
          seen.set(e.category, e.product)
        }
      }
    }
  })

  it('produces events whose parsers actually match them', () => {
    const failures: string[] = []
    for (const s of SCENARIOS) {
      const run = runScenario(s, mitre, lookup, defaultEntities(), ANCHOR)
      for (const e of run.events) {
        if (!e.def || !e.evaluation) continue
        if (e.evaluation.missingConditions.length) {
          failures.push(`${s.id} / ${e.def.name}: ${e.evaluation.missingConditions.length} unmet`)
        }
      }
    }
    expect(failures).toEqual([])
  })

  it('orders the chain forward in time, ending at the anchor', () => {
    const run = runScenario(SCENARIOS[0], mitre, lookup, defaultEntities(), ANCHOR)
    const ts = orderedEvents(run).map((e) => e.atMs)
    expect(ts).toEqual([...ts].sort((a, b) => a - b))
    expect(Math.max(...ts)).toBeLessThanOrEqual(ANCHOR)
  })

  it('correlates on at least one entity across steps', () => {
    // The point of a scenario is that steps share a subject. If no role lands
    // anywhere the chain is just unrelated events.
    for (const s of SCENARIOS) {
      const run = runScenario(s, mitre, lookup, defaultEntities(), ANCHOR)
      const landed = run.events.flatMap((e) => e.entities?.landed ?? [])
      expect(landed.length, s.id).toBeGreaterThan(0)
    }
  })
})

describe('editing', () => {
  it('re-verification notices an edit that breaks a condition', () => {
    const run = runScenario(SCENARIOS[0], mitre, lookup, defaultEntities(), ANCHOR)
    const ev = run.events.find((e) => e.def && e.def.conditions.some(Boolean))!
    const def = ev.def!
    const before = verifyLine(ev.line, def)
    expect(before.missingConditions).toEqual([])

    // Remove a required substring the way a careless hand-edit would.
    const cond = def.conditions.find(Boolean)!
    const broken = ev.line.split(cond).join('')
    const after = verifyLine(broken, def)
    expect(after.missingConditions).toContain(cond)
  })

  it('re-verification accepts a benign edit', () => {
    const run = runScenario(SCENARIOS[0], mitre, lookup, defaultEntities(), ANCHOR)
    const ev = run.events.find((e) => e.def)!
    const edited = `${ev.line} trailing_annotation=1`
    const after = verifyLine(edited, ev.def!)
    expect(after.missingConditions).toEqual([])
    expect(after.nMatched).toBeGreaterThanOrEqual(1)
  })
})
