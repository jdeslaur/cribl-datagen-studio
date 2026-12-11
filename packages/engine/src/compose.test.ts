/**
 * These assertions encode the two mistakes made while authoring the built-in
 * chains by hand. The composer exists to catch them before generate time, so
 * the checks are pinned against the real corpus rather than fixtures.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { corpusDir } from './corpusDir'
import { describe, expect, it } from 'vitest'
import {
  allCategories,
  categoryCoherence,
  productsFor,
  reviewScenario,
  stepFeasibility,
  techniqueCoverage,
  techniqueOptions,
} from './compose'
import type { MitreIndex, Scenario, ScenarioStep } from './scenario'
import { SCENARIOS } from './scenarios'

const mitre = JSON.parse(
  readFileSync(join(corpusDir(), 'mitre.json'), 'utf8'),
) as MitreIndex

const step = (technique: string, category: string, extra: Partial<ScenarioStep> = {}): ScenarioStep => ({
  technique, category, label: 'l', offsetSec: 0, ...extra,
})

describe('technique coverage', () => {
  it('ranks categories by how many parsers observe the technique', () => {
    const cov = techniqueCoverage(mitre, 'T1078')
    expect(cov.length).toBeGreaterThan(3)
    expect(cov[0].category).toBe('identity')
    for (let i = 1; i < cov.length; i++) {
      expect(cov[i - 1].parsers).toBeGreaterThanOrEqual(cov[i].parsers)
    }
    expect(cov[0].products).toBeGreaterThan(0)
  })

  it('returns nothing for a technique the corpus does not map', () => {
    // Active Scanning: real ATT&CK technique, absent here because
    // pre-compromise scanning is not enterprise-observable telemetry.
    expect(techniqueCoverage(mitre, 'T1595')).toEqual([])
  })
})

describe('step feasibility', () => {
  it('accepts a pair the corpus can observe', () => {
    const f = stepFeasibility(mitre, step('T1078', 'identity'))
    expect(f.ok).toBe(true)
    expect(f.parsers).toBeGreaterThan(100)
  })

  it('rejects an unmapped technique and says so plainly', () => {
    const f = stepFeasibility(mitre, step('T1595', 'network'))
    expect(f.ok).toBe(false)
    expect(f.message).toMatch(/not mapped/)
  })

  it('rejects a wrong category and suggests the ones that work', () => {
    // T1204 has parsers only under `cloud`; asking for endpoint is a dead end.
    const f = stepFeasibility(mitre, step('T1204', 'endpoint'))
    expect(f.ok).toBe(false)
    expect(f.message).toMatch(/available: cloud/)
  })

  it('validates an explicitly pinned parser', () => {
    expect(stepFeasibility(mitre, step('T1', 'x', { parser: 'does-not-exist' })).ok).toBe(false)
    const real = Object.keys(mitre.parsers)[0]
    expect(stepFeasibility(mitre, step('T1', 'x', { parser: real })).ok).toBe(true)
  })
})

describe('category coherence', () => {
  it('flags the identity split that forced a re-author', () => {
    // No identity product observes both account enumeration and brute force,
    // so this pairing cannot be made coherent by any planner.
    const c = categoryCoherence(mitre, [step('T1087', 'identity'), step('T1110', 'identity')])
    expect(c).toHaveLength(1)
    expect(c[0].shared).toEqual([])
    expect(productsFor(mitre, 'T1087', 'identity').size).toBeGreaterThan(0)
    expect(productsFor(mitre, 'T1110', 'identity').size).toBeGreaterThan(0)
  })

  it('passes the pairing actually shipped instead', () => {
    const c = categoryCoherence(mitre, [step('T1087', 'endpoint'), step('T1135', 'endpoint')])
    expect(c[0].shared.length).toBeGreaterThan(5)
  })

  it('ignores a category used by only one step', () => {
    expect(categoryCoherence(mitre, [step('T1078', 'identity'), step('T1190', 'web')])).toEqual([])
  })

  it('names the step responsible for a split', () => {
    const c = categoryCoherence(mitre, [
      step('T1110', 'identity'),
      step('T1078', 'identity'),
      step('T1087', 'identity'),
    ])
    expect(c[0].shared).toEqual([])
    // Dropping T1087 (index 2) leaves T1110 + T1078, which do share products,
    // so it is the step responsible for the split.
    expect(c[0].outliers).toContain(2)
  })
})

describe('reviewScenario', () => {
  it('passes every built-in scenario', () => {
    for (const s of SCENARIOS) {
      const r = reviewScenario(mitre, s)
      expect(r.infeasible, s.id).toEqual([])
      expect(r.incoherent.map((c) => c.category), s.id).toEqual([])
      expect(r.disordered, s.id).toBe(false)
    }
  })

  it('counts burst events, not steps', () => {
    const swarm = SCENARIOS.find((s) => s.id === 'agent-swarm-recon-exploit')!
    expect(reviewScenario(mitre, swarm).totalEvents).toBeGreaterThan(100)
  })

  it('spots offsets that are out of chronological order', () => {
    const bad: Scenario = {
      id: 'x', name: 'x', description: '',
      // Offsets count backward from the anchor, so these run backwards.
      steps: [step('T1078', 'identity', { offsetSec: 60 }), step('T1190', 'web', { offsetSec: 600 })],
    }
    expect(reviewScenario(mitre, bad).disordered).toBe(true)
  })
})

describe('picker inputs', () => {
  it('offers only techniques with parsers behind them', () => {
    const opts = techniqueOptions(mitre)
    expect(opts.length).toBeGreaterThan(100)
    expect(opts.some((o) => o.id === 'T1595')).toBe(false)
    expect(opts.find((o) => o.id === 'T1078')?.label).toMatch(/Valid Accounts/)
  })

  it('offers the real category list', () => {
    const cats = allCategories(mitre)
    expect(cats).toContain('endpoint')
    expect(cats).toContain('identity')
    expect(cats).toContain('other')
  })
})
