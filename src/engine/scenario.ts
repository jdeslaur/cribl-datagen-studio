/**
 * Attack scenario model and runner.
 *
 * A scenario is an ordered chain of steps. Each step names a MITRE technique
 * and the product category expected to observe it, and the runner resolves
 * that pair against the corpus mapping to a concrete parser.
 *
 * Three design points worth stating:
 *
 * 1. **Category pins a product, it does not merely cap it.** "One attack per
 *    vendor type" means two endpoint steps must come from the *same* EDR, not
 *    from two different ones. So the first step needing a category chooses a
 *    product and every later step in that category reuses it.
 *
 * 2. **Category also makes selection tractable.** T1078 maps to 4,117 parsers;
 *    picking one blind is close to arbitrary. Intersecting the technique with
 *    the step's category narrows it to a handful, and the runner then picks
 *    the candidate that *verifies best* — which also avoids shipping a step
 *    whose parser happens to generate badly.
 *
 * 3. **`other` is not a category.** 96 products are uncategorized; treating
 *    that bucket as a category would allow only one of them across a whole
 *    scenario.
 */
import { buildLine } from './generate'
import {
  createContext,
  entityReport,
  scenarioClocks,
  variedValue,
  type EntityReport,
  type EntityRole,
  type EntityValues,
} from './entities'
import type { Evaluation, ParserDef } from './types'

export const UNCATEGORIZED = 'other'

export interface MitreIndex {
  techniques: Record<string, { name: string; parsers: string[] }>
  useCases: Record<string, { parsers: string[] }>
  parsers: Record<string, { techniques: string[]; useCases: string[]; product: string; category: string }>
  products: Record<string, { category: string; dataTypes: string[]; nParsers: number }>
}

export interface ScenarioStep {
  /** MITRE technique id, e.g. "T1566.002". */
  technique: string
  /** What this step represents, in plain language. */
  label: string
  /** Product category expected to observe it, e.g. "email", "endpoint". */
  category: string
  /** Seconds before the anchor moment. Larger = earlier in the chain. */
  offsetSec: number
  /** Pin a specific parser instead of resolving from the mapping. */
  parser?: string
  /** Roles this step is meant to correlate on; surfaced in the UI. */
  roles?: EntityRole[]
  /**
   * Events this step emits. Default 1.
   *
   * A swarm is defined by volume and concurrency rather than by a sequence, so
   * a rate- or cardinality-based detection cannot fire on one event per step.
   */
  repeat?: number
  /**
   * Seconds across which the repeats are spread, ending at `offsetSec`. A
   * tight spread relative to `repeat` is the machine-paced signature: no human
   * enumerates 20 hosts in 40 seconds.
   */
  spreadSec?: number
  /**
   * Roles that change per repeat. Holding everything constant would emit the
   * same event N times, which reads as a replay rather than a swarm.
   */
  vary?: EntityRole[]
}

export interface Scenario {
  id: string
  name: string
  description: string
  steps: ScenarioStep[]
}

export interface ScenarioEvent {
  step: ScenarioStep
  /** Null when no parser could be resolved for the technique/category pair. */
  def: ParserDef | null
  techniqueName: string
  product: string
  category: string
  atMs: number
  /** Generated line; replaced verbatim once a human edits it. */
  line: string
  edited: boolean
  evaluation: Evaluation | null
  entities: EntityReport | null
  /** Position within this step's burst, and the burst size. */
  repeatIndex: number
  repeatTotal: number
  /** Why a step produced nothing, when it did. */
  unresolved?: string
  /**
   * Set when the category's planned product had no parser for this technique,
   * so another vendor in the same category was used. Surfaced rather than
   * hidden: it is exactly the "alert from two EDRs" tell the stack is meant to
   * prevent, and the operator should know it happened.
   */
  stackDeviation?: string
}

export interface ScenarioRun {
  scenario: Scenario
  anchorMs: number
  entities: EntityValues
  events: ScenarioEvent[]
  /** Product chosen per category, so the estate stays coherent. */
  stack: Record<string, string>
}

/** Parser definitions, keyed by name, for whatever vendors are loaded. */
export type DefLookup = (name: string) => ParserDef | undefined

/** How many candidates to generate before choosing. Keeps resolution fast. */
const MAX_CANDIDATES = 24

function rank(ev: Evaluation): number {
  // Conditions dominate: a step whose parser will not match the event is
  // worthless regardless of how many fields it extracts.
  const cond = ev.missingConditions.length === 0 ? 1000 : 0
  const json = ev.jsonValid === false ? 0 : 100
  const cov = ev.nFields ? (100 * ev.nMatched) / ev.nFields : 0
  return cond + json + cov
}

/** Parsers mapped to a step's technique that sit in the step's category. */
function categoryCandidates(step: ScenarioStep, mitre: MitreIndex): string[] {
  const technique = mitre.techniques[step.technique]
  if (!technique) return []
  return technique.parsers.filter((n) => mitre.parsers[n]?.category === step.category)
}

/**
 * Choose one product per category *before* generating anything.
 *
 * Resolving greedily step by step does not work: the product chosen for the
 * first endpoint step may have no parser for a later endpoint technique, and
 * falling back then silently breaks the one-product-per-category rule. So each
 * category picks the product covering the most of its steps.
 *
 * Ties are broken by how thoroughly the corpus models the product, not by
 * name: most products cover exactly one step, so an alphabetical tie-break
 * filled every stack with obscure A-named vendors. Parser count is a decent
 * proxy for "is this a representative product for the role".
 */
export function planStack(
  scenario: Scenario,
  mitre: MitreIndex,
): Record<string, string> {
  const stepsByCategory = new Map<string, ScenarioStep[]>()
  for (const step of scenario.steps) {
    if (step.parser || step.category === UNCATEGORIZED) continue
    const arr = stepsByCategory.get(step.category)
    if (arr) arr.push(step)
    else stepsByCategory.set(step.category, [step])
  }

  const stack: Record<string, string> = {}
  for (const [category, steps] of stepsByCategory) {
    // product -> how many of this category's steps it can cover
    const coverage = new Map<string, number>()
    for (const step of steps) {
      const products = new Set<string>()
      for (const name of categoryCandidates(step, mitre)) {
        products.add(mitre.parsers[name].product)
      }
      for (const p of products) coverage.set(p, (coverage.get(p) ?? 0) + 1)
    }
    if (!coverage.size) continue
    const weight = (p: string) => mitre.products[p]?.nParsers ?? 0
    const best = [...coverage.entries()].sort(
      (a, b) => b[1] - a[1] || weight(b[0]) - weight(a[0]) || a[0].localeCompare(b[0]),
    )[0]
    stack[category] = best[0]
  }
  return stack
}

function candidatesFor(
  step: ScenarioStep,
  mitre: MitreIndex,
  stack: Record<string, string>,
): { names: string[]; deviated: boolean } {
  if (step.parser) return { names: [step.parser], deviated: false }
  const inCategory = categoryCandidates(step, mitre)
  const product = step.category !== UNCATEGORIZED ? stack[step.category] : undefined
  if (!product) return { names: inCategory, deviated: false }
  const inProduct = inCategory.filter((n) => mitre.parsers[n].product === product)
  // The planned product cannot cover this technique. Falling back is better
  // than an empty step, but it is a deviation and is reported as one.
  return inProduct.length
    ? { names: inProduct, deviated: false }
    : { names: inCategory, deviated: true }
}

export function runScenario(
  scenario: Scenario,
  mitre: MitreIndex,
  lookup: DefLookup,
  entities: EntityValues,
  anchorMs = Date.now(),
): ScenarioRun {
  const clocks = scenarioClocks(anchorMs, scenario.steps.map((s) => s.offsetSec))
  const stack = planStack(scenario, mitre)
  const events: ScenarioEvent[] = []

  scenario.steps.forEach((step, i) => {
    const clock = clocks[i]
    const { names, deviated } = candidatesFor(step, mitre, stack)
    const resolvable = names.filter((n) => lookup(n))

    if (!resolvable.length) {
      events.push({
        step,
        def: null,
        techniqueName: mitre.techniques[step.technique]?.name ?? '',
        product: '',
        category: step.category,
        atMs: clock.atMs,
        line: '',
        edited: false,
        evaluation: null,
        entities: null,
        repeatIndex: 0,
        repeatTotal: 0,
        unresolved: names.length
          ? `${names.length} parser(s) map to ${step.technique} in category "${step.category}", but none are loaded`
          : `no parser maps to ${step.technique} in category "${step.category}"`,
      })
      return
    }

    // Resolve the parser once per step, not once per event: a burst from one
    // source should come from one product, and trying every candidate for
    // every repeat would multiply the work by the burst size for no gain.
    let best: { name: string; ev: Evaluation; report: EntityReport } | null = null
    for (const name of resolvable.slice(0, MAX_CANDIDATES)) {
      const def = lookup(name)!
      const ctx = createContext(entities, clock)
      const ev = buildLine(def, i, ctx)
      if (!best || rank(ev) > rank(best.ev)) {
        best = { name, ev, report: entityReport(ctx) }
      }
    }

    const def = lookup(best!.name)!
    const meta = mitre.parsers[best!.name]
    const product = meta?.product ?? `${def.vendor}/${def.product}`
    const deviation = deviated
      ? `${stack[step.category]} has no parser for ${step.technique}; used ${product}`
      : undefined

    const total = Math.max(1, step.repeat ?? 1)
    const spread = step.spreadSec ?? 0
    for (let k = 0; k < total; k++) {
      // Repeats run from earliest to the step's own offset, so a burst builds
      // up to its nominal moment rather than starting there.
      const backSec = total > 1 ? Math.round((spread * (total - 1 - k)) / (total - 1)) : 0
      const atMs = clock.atMs - backSec * 1000

      const perEvent: EntityValues = { ...entities }
      for (const role of step.vary ?? []) {
        const v = variedValue(role, k)
        if (v !== undefined) perEvent[role] = v
      }

      // k=0 reuses the evaluation from resolution; later repeats regenerate so
      // the varied entities actually appear in the line.
      let ev = best!.ev
      let report = best!.report
      if (k > 0 || (step.vary?.length ?? 0) > 0) {
        const ctx = createContext(perEvent, { atMs })
        ev = buildLine(def, i + k, ctx)
        report = entityReport(ctx)
      }

      events.push({
        stackDeviation: deviation,
        step,
        def,
        techniqueName: mitre.techniques[step.technique]?.name ?? '',
        product,
        category: step.category,
        atMs,
        line: ev.line,
        edited: false,
        evaluation: ev,
        entities: report,
        repeatIndex: k,
        repeatTotal: total,
      })
    }
  })

  return { scenario, anchorMs, entities, events, stack }
}

/**
 * Vendors whose definition chunks must be loaded to run this scenario.
 *
 * Driven by the planned stack rather than by every candidate: T1078 alone maps
 * to 2,195 identity parsers spread across most of the corpus, so resolving
 * from the full candidate set would mean fetching all 6.8 MB. Planning first
 * narrows it to roughly one vendor per category.
 *
 * Categories with no planned product (and explicitly pinned parsers) still
 * contribute their own vendors.
 */
export function vendorsFor(scenario: Scenario, mitre: MitreIndex): string[] {
  const stack = planStack(scenario, mitre)
  const out = new Set<string>()
  for (const product of Object.values(stack)) out.add(product.split('/')[0])
  for (const step of scenario.steps) {
    if (step.parser) {
      const meta = mitre.parsers[step.parser]
      if (meta) out.add(meta.product.split('/')[0])
      continue
    }
    // No planned product for this category: fall back to its candidates so the
    // step can still resolve.
    if (!stack[step.category]) {
      for (const n of categoryCandidates(step, mitre)) {
        out.add(mitre.parsers[n].product.split('/')[0])
      }
    }
  }
  return [...out]
}

/** Events in chronological order, as they would arrive on the wire. */
export function orderedEvents(run: ScenarioRun): ScenarioEvent[] {
  return [...run.events].filter((e) => e.line).sort((a, b) => a.atMs - b.atMs)
}
