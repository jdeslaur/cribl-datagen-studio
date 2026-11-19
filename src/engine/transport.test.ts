import { describe, expect, it } from 'vitest'
import { hecTransport, makeRunId, toOutbound, type OutboundEvent } from './transport'
import type { ScenarioEvent } from './scenario'

const events: OutboundEvent[] = [
  { line: 'first event line', atMs: Date.UTC(2031, 2, 14, 9, 0, 0), product: 'Okta/Okta_Adaptive_MFA', parser: 'okta-login', dataType: 'app-login' },
  { line: 'second event line', atMs: Date.UTC(2031, 2, 14, 9, 30, 0), product: 'CrowdStrike/Falcon', parser: 'cs-alert', dataType: 'alert' },
  { line: 'third event line', atMs: Date.UTC(2031, 2, 14, 10, 0, 0), product: 'CrowdStrike/Falcon', parser: 'cs-proc', dataType: 'process-created' },
]

describe('HEC transport', () => {
  it('sends time in epoch seconds, not milliseconds', () => {
    const [req] = hecTransport.build([events[0]], { runId: 'r1', batchSize: 10 })
    const obj = JSON.parse(req.body)
    expect(obj.time).toBe(Date.UTC(2031, 2, 14, 9, 0, 0) / 1000)
    // The failure this guards: ms passed as seconds dates events to ~year 57000.
    expect(new Date(obj.time * 1000).getUTCFullYear()).toBe(2031)
  })

  it('preserves the raw line verbatim as a string', () => {
    const tricky = 'CEF:0|V|P|1.0|sig|name|5|a="quoted" b={json} c=\\escaped'
    const [req] = hecTransport.build(
      [{ ...events[0], line: tricky }],
      { runId: 'r1', batchSize: 10 },
    )
    const obj = JSON.parse(req.body)
    expect(typeof obj.event).toBe('string')
    expect(obj.event).toBe(tricky)
  })

  it('stamps the run id on every event', () => {
    const [req] = hecTransport.build(events, { runId: 'run-abc', batchSize: 10 })
    const objs = req.body.split('\n').map((l) => JSON.parse(l))
    expect(objs).toHaveLength(3)
    for (const o of objs) expect(o.fields.datagen_run_id).toBe('run-abc')
  })

  it('batches and reports the count per request', () => {
    const reqs = hecTransport.build(events, { runId: 'r', batchSize: 2 })
    expect(reqs.map((r) => r.eventCount)).toEqual([2, 1])
    expect(reqs[0].body.split('\n')).toHaveLength(2)
    expect(reqs.every((r) => r.path === '/services/collector/event')).toBe(true)
  })

  it('omits index unless asked, and honours a sourcetype override', () => {
    const [plain] = hecTransport.build([events[0]], { runId: 'r', batchSize: 10 })
    expect(JSON.parse(plain.body).index).toBeUndefined()
    expect(JSON.parse(plain.body).sourcetype).toBe('app-login')

    const [over] = hecTransport.build([events[0]], {
      runId: 'r', batchSize: 10, index: 'main', sourcetype: 'custom:st',
    })
    expect(JSON.parse(over.body).index).toBe('main')
    expect(JSON.parse(over.body).sourcetype).toBe('custom:st')
  })

  it('carries no credential: auth is the proxy layer\'s job', () => {
    const [req] = hecTransport.build(events, { runId: 'r', batchSize: 10 })
    const headerBlob = JSON.stringify(req.headers).toLowerCase()
    expect(headerBlob).not.toContain('splunk ')
    expect(headerBlob).not.toContain('authorization')
  })
})

describe('run id', () => {
  it('is sortable by time and unique per firing', () => {
    const a = makeRunId('ransomware', new Date(Date.UTC(2031, 0, 2, 3, 4, 5)))
    const b = makeRunId('ransomware', new Date(Date.UTC(2031, 0, 2, 3, 4, 6)))
    expect(a.startsWith('ransomware-20310102T030405Z-')).toBe(true)
    expect(a < b).toBe(true)
    // Two firings in the same second must still differ.
    const pair = new Set(
      Array.from({ length: 50 }, () => makeRunId('x', new Date(0))),
    )
    expect(pair.size).toBeGreaterThan(40)
  })
})

describe('toOutbound', () => {
  const mk = (atMs: number, line: string, name: string): ScenarioEvent =>
    ({
      step: { technique: 'T1', label: 'l', category: 'c', offsetSec: 0 },
      def: { name, vendor: 'V', product: 'P', dataType: 'dt', conditions: [], fields: [] },
      techniqueName: '', product: 'V/P', category: 'c', atMs,
      line, edited: false, evaluation: null, entities: null,
    }) as unknown as ScenarioEvent

  it('applies hand edits and orders chronologically', () => {
    const evs = [mk(3000, 'late', 'p1'), mk(1000, 'early', 'p2')]
    const out = toOutbound(evs, ['LATE EDITED', 'early'])
    expect(out.map((e) => e.line)).toEqual(['early', 'LATE EDITED'])
    expect(out[0].atMs).toBeLessThan(out[1].atMs)
  })

  it('drops unresolved steps rather than sending blanks', () => {
    const evs = [mk(1000, '', 'p1'), mk(2000, 'ok', 'p2')]
    expect(toOutbound(evs, ['', 'ok'])).toHaveLength(1)
  })
})
