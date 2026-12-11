import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { corpusDir } from './corpusDir'
import { describe, expect, it } from 'vitest'
import { buildLine } from './generate'
import { createContext, defaultEntities, entityReport, scenarioClocks } from './entities'
import type { ParserDef } from './types'

const CORPUS = join(corpusDir(), 'v')

function load(vendorFile: string): ParserDef[] {
  return JSON.parse(readFileSync(join(CORPUS, vendorFile), 'utf8')) as ParserDef[]
}

function find(name: string): ParserDef {
  for (const f of readdirSync(CORPUS)) {
    if (!f.endsWith('.json')) continue
    const hit = load(f).find((d) => d.name === name)
    if (hit) return hit
  }
  throw new Error(`parser ${name} not in exported corpus`)
}

describe('entity pinning', () => {
  it('forces the pinned actor across unrelated parsers', () => {
    const entities = { actor: 'victim.user', sourceIp: '198.51.100.77' }
    const names = ['abnormal-dlp-email-alert', 'asa-aaa-cef-vpn-start']
    for (const name of names) {
      const def = find(name)
      const ctx = createContext(entities)
      const res = buildLine(def, 0, ctx)
      // Every role that landed must be visible in the event itself.
      for (const role of ctx.landed) {
        expect(res.line, `${name} / ${role}`).toContain(entities[role as 'actor'])
      }
      // Pinning must never break the definition's own constraints.
      expect(res.missingConditions, name).toEqual([])
      expect(res.jsonValid === false, name).toBe(false)
    }
  })

  it('reports a rejection instead of silently substituting', () => {
    // A group that only accepts a literal cannot be pinned to anything else.
    const def: ParserDef = {
      name: 'narrow', vendor: 'V', product: 'P', dataType: 'd',
      conditions: ['"type":'],
      fields: ['"type":\\s{0,100}"({user}Root)"'],
    }
    const ctx = createContext({ actor: 'jdoe' })
    const res = buildLine(def, 0, ctx)
    expect(ctx.landed.has('actor')).toBe(false)
    expect(ctx.rejected.has('actor')).toBe(true)
    // The fallback still produces a legal value, so the event stays valid.
    expect(res.line).toContain('Root')
    expect(res.missingConditions).toEqual([])
  })

  it('distinguishes a pin that was refused from one never consulted', () => {
    // No capture group here belongs to the `process` role, so pinning it can
    // have had no effect. That must not be reported as success.
    const def: ParserDef = {
      name: 'narrow', vendor: 'V', product: 'P', dataType: 'd',
      conditions: ['"type":'],
      fields: ['"type":\\s{0,100}"({user}Root)"'],
    }
    const ctx = createContext({ actor: 'jdoe', process: 'evil.exe' })
    buildLine(def, 0, ctx)
    const r = entityReport(ctx)
    expect(r.rejected).toContain('actor')   // offered, pattern refused it
    expect(r.unapplied).toContain('process') // never offered at all
    expect(r.landed).toEqual([])
  })

  it('leaves standalone generation untouched when no entities are given', () => {
    const def = find('abnormal-dlp-email-alert')
    const a = buildLine(def, 0)
    const b = buildLine(def, 0, undefined)
    expect(a.line).toBe(b.line)
  })
})

describe('scenario clock', () => {
  it('anchors events to fire time rather than the fixed base', () => {
    const def = find('abnormal-dlp-email-alert')
    const anchor = Date.UTC(2031, 2, 14, 9, 15, 0)
    const ctx = createContext({}, { atMs: anchor })
    const res = buildLine(def, 0, ctx)
    // The corpus timestamp format for this parser is yyyy-MM-dd'T'HH:mm:ssZ.
    expect(res.line).toContain('2031-03-14T09:15:00Z')
    // And the un-anchored default must still be the fixed base.
    expect(buildLine(def, 0).line).toContain('2026-10-27')
  })

  it('orders a chain backward from the anchor so it reads as a completed attack', () => {
    const anchor = Date.UTC(2031, 2, 14, 10, 0, 0)
    const clocks = scenarioClocks(anchor, [3060, 2280, 1020, 0])
    const times = clocks.map((c) => c.atMs)
    expect(times).toEqual([...times].sort((a, b) => a - b))
    expect(times[times.length - 1]).toBe(anchor)
    expect((anchor - times[0]) / 60000).toBe(51)
  })

  it('gives a usable default cast of entities', () => {
    const e = defaultEntities(0)
    expect(e.actorEmail).toContain(e.actor!)
    expect(e.sourceHost).toBeTruthy()
  })
})
