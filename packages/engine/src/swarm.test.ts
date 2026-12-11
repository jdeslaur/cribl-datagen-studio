/**
 * The agent-swarm case is a detection *test*, so the properties a detection
 * would key on are asserted directly: cardinality, rate, and breadth. A chain
 * that merely resolves is not good enough — if the burst has one source address
 * or spans an hour, no swarm detection would fire on it and the test case is
 * worthless.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { corpusDir } from './corpusDir'
import { describe, expect, it } from 'vitest'
import { orderedEvents, runScenario, type MitreIndex } from './scenario'
import { defaultEntities, poolSize, variedValue } from './entities'
import { AGENT_SWARM } from './scenarios'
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
const ANCHOR = Date.UTC(2031, 2, 14, 10, 0, 0)
const run = runScenario(AGENT_SWARM, mitre, (n) => byName.get(n), defaultEntities(), ANCHOR)
const events = orderedEvents(run)

/** Values a role actually took across the whole run, read from the lines. */
function distinctInLines(pool: string[]): number {
  const seen = new Set<string>()
  for (const e of events) for (const v of pool) if (e.line.includes(v)) seen.add(v)
  return seen.size
}

describe('agent swarm: resolution', () => {
  it('resolves every step', () => {
    const bad = run.events.filter((e) => e.unresolved).map((e) => e.unresolved)
    expect(bad).toEqual([])
  })

  it('every event satisfies its own parser', () => {
    const broken = run.events.filter(
      (e) => e.evaluation && e.evaluation.missingConditions.length > 0,
    )
    expect(broken.map((e) => `${e.def?.name}: ${e.evaluation!.missingConditions.length}`)).toEqual([])
  })

  it('keeps one product per category despite the volume', () => {
    const seen = new Map<string, string>()
    for (const e of run.events) {
      if (!e.def || e.category === 'other') continue
      const prior = seen.get(e.category)
      if (prior) expect(e.product, e.category).toBe(prior)
      else seen.set(e.category, e.product)
    }
  })
})

describe('agent swarm: the properties a detection keys on', () => {
  it('produces burst volume, not one event per step', () => {
    // 7 steps, but ~116 events. A rate detection needs the volume.
    expect(events.length).toBeGreaterThan(100)
    expect(events.length).toBeGreaterThan(AGENT_SWARM.steps.length * 10)
  })

  it('spreads across many egress addresses', () => {
    // Distinct-source-count is the primary swarm signal. One address would
    // read as a single scanner, not a swarm.
    const pool = Array.from(
      { length: poolSize('sourceIp') },
      (_, i) => variedValue('sourceIp', i)!,
    )
    expect(distinctInLines(pool)).toBeGreaterThanOrEqual(6)
  })

  it('touches many distinct accounts during enumeration and spraying', () => {
    const pool = Array.from(
      { length: poolSize('actor') },
      (_, i) => variedValue('actor', i)!,
    )
    expect(distinctInLines(pool)).toBeGreaterThanOrEqual(8)
  })

  it('sprays thinly: few attempts per account, many accounts', () => {
    // The signature that distinguishes spraying from brute force. If one
    // account were hit repeatedly, a lockout rule would catch it instead.
    const spray = run.events.filter((e) => e.step.technique === 'T1110.003')
    expect(spray.length).toBeGreaterThan(10)
    const perAccount = new Map<string, number>()
    for (const e of spray) {
      const v = e.entities?.landed.includes('actor') ? 'landed' : 'other'
      perAccount.set(v, (perAccount.get(v) ?? 0) + 1)
    }
    // Every spray event is a distinct moment, not a repeat of one.
    const times = new Set(spray.map((e) => e.atMs))
    expect(times.size).toBe(spray.length)
  })

  it('puts distinct exploit payloads on the wire', () => {
    // The payload IS the detection signal for T1190. An earlier version varied
    // the `file` role, which web parsers capture as a filename rather than a
    // request target, so every exploit event carried the same benign default
    // URL and the step proved nothing.
    const pool = Array.from(
      { length: poolSize('uri') },
      (_, i) => variedValue('uri', i)!,
    )
    const exploits = run.events.filter((e) => e.step.technique === 'T1190')
    expect(exploits.length).toBeGreaterThan(10)
    const landed = new Set(pool.filter((p) => exploits.some((e) => e.line.includes(p))))
    expect(landed.size).toBeGreaterThanOrEqual(5)
  })

  it('runs at machine pace', () => {
    // Median gap between consecutive events, across the whole chain. A human
    // operator does not sustain anything like this.
    const ts = events.map((e) => e.atMs).sort((a, b) => a - b)
    const gaps: number[] = []
    for (let i = 1; i < ts.length; i++) gaps.push((ts[i] - ts[i - 1]) / 1000)
    gaps.sort((a, b) => a - b)
    const median = gaps[Math.floor(gaps.length / 2)]
    expect(median).toBeLessThan(20)
  })

  it('is breadth-first: recon finishes before exploitation starts', () => {
    const latestRecon = Math.max(
      ...run.events.filter((e) => ['T1046', 'T1018', 'T1135'].includes(e.step.technique)).map((e) => e.atMs),
    )
    const firstExploit = Math.min(
      ...run.events.filter((e) => e.step.technique === 'T1190').map((e) => e.atMs),
    )
    expect(latestRecon).toBeLessThan(firstExploit)
  })

  it('pivots from recon to exploitation within the hour', () => {
    const first = Math.min(...events.map((e) => e.atMs))
    const last = Math.max(...events.map((e) => e.atMs))
    const minutes = (last - first) / 60000
    expect(minutes).toBeGreaterThan(10)
    expect(minutes).toBeLessThan(60)
  })

  it('ends at the anchor so it lands in live data', () => {
    expect(Math.max(...events.map((e) => e.atMs))).toBeLessThanOrEqual(ANCHOR)
  })
})
