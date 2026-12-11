/**
 * Feasibility checks for composed scenarios.
 *
 * Authoring the built-in chains by hand surfaced two failure modes, and both
 * are invisible until you try to generate:
 *
 * 1. **An unresolvable pair.** A (technique, category) combination with no
 *    parsers behind it produces a step that silently yields nothing. T1595 has
 *    no parsers at all; T1204 has parsers only under `cloud`.
 *
 * 2. **An incoherent category.** Two steps in one category whose product sets
 *    do not intersect force the stack to deviate, which is exactly the "alert
 *    from two different EDRs" tell the stack exists to prevent. T1087 and
 *    T1110 share *zero* identity products, so putting both on identity cannot
 *    work however the planner is written.
 *
 * Both are cheap to compute up front, so the composer reports them while the
 * step is being edited rather than letting the user discover them later.
 */
import type { MitreIndex, Scenario, ScenarioStep } from './scenario'
import { UNCATEGORIZED } from './scenario'

export interface CategoryCoverage {
  category: string
  parsers: number
  products: number
}

/** What a technique can be observed by, best-covered category first. */
export function techniqueCoverage(mitre: MitreIndex, technique: string): CategoryCoverage[] {
  const t = mitre.techniques[technique]
  if (!t) return []
  const byCat = new Map<string, { parsers: number; products: Set<string> }>()
  for (const name of t.parsers) {
    const meta = mitre.parsers[name]
    if (!meta) continue
    let e = byCat.get(meta.category)
    if (!e) {
      e = { parsers: 0, products: new Set() }
      byCat.set(meta.category, e)
    }
    e.parsers++
    e.products.add(meta.product)
  }
  return [...byCat.entries()]
    .map(([category, e]) => ({ category, parsers: e.parsers, products: e.products.size }))
    .sort((a, b) => b.parsers - a.parsers)
}

/** Products that can observe this technique in this category. */
export function productsFor(mitre: MitreIndex, technique: string, category: string): Set<string> {
  const out = new Set<string>()
  const t = mitre.techniques[technique]
  if (!t) return out
  for (const name of t.parsers) {
    const meta = mitre.parsers[name]
    if (meta && meta.category === category) out.add(meta.product)
  }
  return out
}

export interface StepFeasibility {
  ok: boolean
  parsers: number
  products: number
  message?: string
}

export function stepFeasibility(mitre: MitreIndex, step: ScenarioStep): StepFeasibility {
  if (step.parser) {
    const meta = mitre.parsers[step.parser]
    return meta
      ? { ok: true, parsers: 1, products: 1 }
      : { ok: false, parsers: 0, products: 0, message: `parser "${step.parser}" is not in the corpus` }
  }
  if (!mitre.techniques[step.technique]) {
    return {
      ok: false,
      parsers: 0,
      products: 0,
      message: `${step.technique} is not mapped by the corpus at all`,
    }
  }
  const cov = techniqueCoverage(mitre, step.technique)
  const hit = cov.find((c) => c.category === step.category)
  if (!hit) {
    const alt = cov.slice(0, 3).map((c) => `${c.category} (${c.parsers})`).join(', ')
    return {
      ok: false,
      parsers: 0,
      products: 0,
      message: alt
        ? `no parser observes ${step.technique} as ${step.category}; available: ${alt}`
        : `no parser observes ${step.technique} in any category`,
    }
  }
  return { ok: true, parsers: hit.parsers, products: hit.products }
}

export interface CategoryCoherence {
  category: string
  /** Indices of the steps using this category. */
  stepIndexes: number[]
  /** Products able to cover every one of those steps. */
  shared: string[]
  /**
   * Steps whose product set does not include any of the best-covered products,
   * i.e. the ones responsible for the split.
   */
  outliers: number[]
}

/**
 * Categories used by more than one step, and whether a single product can
 * serve all of them.
 *
 * `shared` empty means the stack must deviate: no one product observes every
 * technique assigned to that category, so the scenario will draw from two
 * vendors of the same type no matter how the planner behaves.
 */
export function categoryCoherence(mitre: MitreIndex, steps: ScenarioStep[]): CategoryCoherence[] {
  const byCat = new Map<string, number[]>()
  steps.forEach((s, i) => {
    if (s.parser || s.category === UNCATEGORIZED) return
    const arr = byCat.get(s.category)
    if (arr) arr.push(i)
    else byCat.set(s.category, [i])
  })

  const out: CategoryCoherence[] = []
  for (const [category, stepIndexes] of byCat) {
    if (stepIndexes.length < 2) continue
    const sets = stepIndexes.map((i) => productsFor(mitre, steps[i].technique, category))
    let shared = [...(sets[0] ?? [])]
    for (const s of sets.slice(1)) shared = shared.filter((p) => s.has(p))

    // When nothing is shared, name the steps responsible: a step is an outlier
    // if removing it leaves the rest coherent. Comparing each step against the
    // *largest* peer instead misses a step that overlaps one peer but not
    // another, which is the common case with three or more steps.
    //
    // If two steps are jointly responsible, no single removal fixes it and this
    // is empty — honest, rather than blaming an arbitrary one.
    let outliers: number[] = []
    if (!shared.length && sets.length > 2) {
      outliers = stepIndexes.filter((_idx, k) => {
        const others = sets.filter((_s, j) => j !== k)
        let inter = [...others[0]]
        for (const s of others.slice(1)) inter = inter.filter((p) => s.has(p))
        return inter.length > 0
      })
    }
    out.push({ category, stepIndexes, shared: shared.sort(), outliers })
  }
  return out
}

/** Anything that would make a composed scenario misbehave at generate time. */
export interface ScenarioIssues {
  infeasible: { index: number; message: string }[]
  incoherent: CategoryCoherence[]
  /** Steps whose offsets put them out of chronological order. */
  disordered: boolean
  totalEvents: number
}

export function reviewScenario(mitre: MitreIndex, scenario: Scenario): ScenarioIssues {
  const infeasible: { index: number; message: string }[] = []
  scenario.steps.forEach((s, i) => {
    const f = stepFeasibility(mitre, s)
    if (!f.ok) infeasible.push({ index: i, message: f.message ?? 'unresolvable' })
  })
  const offsets = scenario.steps.map((s) => s.offsetSec)
  // Offsets count backward from the anchor, so a well-ordered chain descends.
  const disordered = offsets.some((o, i) => i > 0 && o > offsets[i - 1])
  return {
    infeasible,
    incoherent: categoryCoherence(mitre, scenario.steps).filter((c) => !c.shared.length),
    disordered,
    totalEvents: scenario.steps.reduce((n, s) => n + Math.max(1, s.repeat ?? 1), 0),
  }
}

/** Every category the corpus has parsers for, for populating pickers. */
export function allCategories(mitre: MitreIndex): string[] {
  return [...new Set(Object.values(mitre.products).map((p) => p.category))].sort()
}

/** Techniques that have at least one parser, with display labels. */
export function techniqueOptions(mitre: MitreIndex): { id: string; label: string }[] {
  return Object.entries(mitre.techniques)
    .filter(([, t]) => t.parsers.length > 0)
    .map(([id, t]) => ({ id, label: t.name ? `${id} — ${t.name}` : id }))
    .sort((a, b) => a.id.localeCompare(b.id))
}
