/**
 * The baseline's job is to be learnable and irregular at the same time, so
 * these assert statistical properties rather than exact output. Each one
 * corresponds to a way the baseline would read as generated if it were absent.
 */
import { describe, expect, it } from 'vitest'
import {
  baselineEntities,
  baselineFor,
  baselineSummary,
  dayFactor,
  hourIntensity,
  planBaseline,
  type BaselineEvent,
} from './baseline'
import { ROSTER, identity } from './roster'
import { scenarioClocks } from './entities'
import { rng, zipf } from './random'

// A Monday, so weekday/weekend assertions are not at the mercy of the date
// the suite happens to run on. Two full weeks.
const FROM = Date.UTC(2026, 0, 5)
const TO = FROM + 14 * 86_400_000
const OPTS = { seed: 'test-baseline', fromMs: FROM, toMs: TO }

/** Coefficient of variation of consecutive gaps. */
function gapCv(times: number[]): number {
  const gaps: number[] = []
  for (let i = 1; i < times.length; i++) gaps.push(times[i] - times[i - 1])
  const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length
  const varr = gaps.reduce((a, g) => a + (g - mean) ** 2, 0) / gaps.length
  return Math.sqrt(varr) / mean
}

function localHourOf(at: number, offset: number): number {
  const shifted = at + offset * 3600_000
  return ((shifted % 86_400_000) + 86_400_000) % 86_400_000 / 3600_000
}

describe('reproducibility', () => {
  it('is identical for the same seed and differs for another', () => {
    const a = planBaseline(OPTS)
    const b = planBaseline(OPTS)
    expect(b).toEqual(a)

    const c = planBaseline({ ...OPTS, seed: 'different' })
    expect(c.length).toBeGreaterThan(0)
    expect(c.map((e) => e.atMs)).not.toEqual(a.map((e) => e.atMs))
  })

  it('seeds each identity independently, so the roster can grow', () => {
    // An identity's stream is seeded from `${seed}:${user}`, not from one
    // shared generator. Without that, adding a person would shift everybody
    // else's history and invalidate a baseline already in use.
    const full = planBaseline(OPTS).filter((e) => e.user === 'jdoe')
    const subset = planBaseline({
      ...OPTS,
      identities: ROSTER.filter((i) => i.user === 'jdoe' || i.user === 'mchen'),
    }).filter((e) => e.user === 'jdoe')

    expect(subset).toEqual(full)
  })
})

describe('the window is respected', () => {
  it('emits nothing outside [fromMs, toMs)', () => {
    const events = planBaseline(OPTS)
    expect(events.length).toBeGreaterThan(1000)
    expect(events.every((e) => e.atMs >= FROM && e.atMs < TO)).toBe(true)
  })

  it('returns nothing for an inverted or empty window', () => {
    expect(planBaseline({ ...OPTS, toMs: FROM })).toEqual([])
    expect(planBaseline({ ...OPTS, toMs: FROM - 1000 })).toEqual([])
  })
})

describe('irregularity: this is what stops it reading as bots', () => {
  it('clusters events, rather than spacing them evenly', () => {
    // A Poisson/clustered process has a coefficient of variation above 1;
    // evenly spaced events sit at 0. This single number is the difference
    // between a believable baseline and a metronome.
    const s = baselineSummary(planBaseline(OPTS))
    expect(s.gapCv).toBeGreaterThan(1)
  })

  it('is markedly more irregular than the attack generator, by design', () => {
    // scenarioClocks() spaces events exactly — that regularity IS the swarm
    // detection signal. Asserting the contrast keeps the two from drifting
    // toward each other: if someone "improves" the baseline by making it
    // evenly paced, or adds jitter to the attack clock, this fails.
    const offsets = Array.from({ length: 40 }, (_, i) => i * 30)
    const attack = scenarioClocks(TO, offsets).map((c) => c.atMs).sort((a, b) => a - b)
    const attackCv = gapCv(attack)

    const baseline = baselineSummary(planBaseline(OPTS)).gapCv

    expect(attackCv).toBeLessThan(0.01)
    expect(baseline).toBeGreaterThan(attackCv * 50)
  })
})

describe('learnability: this is what makes it a baseline', () => {
  it('keeps each identity on a dominant habitual host', () => {
    const s = baselineSummary(planBaseline(OPTS))
    const multiHost = s.perUser.filter((u) => (identity(u.user)?.hosts.length ?? 0) > 1)
    expect(multiHost.length).toBeGreaterThan(3)
    // Zipf weights put well over half an identity's activity on host #1, so a
    // model has a clear primary to profile. A uniform pick would sit near
    // 1/hosts.length and leave nothing learnable.
    for (const u of multiHost) expect(u.hostShare).toBeGreaterThan(0.5)
  })

  it('keeps that preference stable across separate windows', () => {
    // Stability over time is the property that distinguishes a profile from
    // noise. Re-rolling preferences per window would mean nothing to learn.
    const first = baselineSummary(planBaseline(OPTS))
    const later = baselineSummary(
      planBaseline({ ...OPTS, fromMs: TO, toMs: TO + 14 * 86_400_000 }),
    )
    const byUser = new Map(later.perUser.map((u) => [u.user, u.topHost]))
    for (const u of first.perUser) expect(byUser.get(u.user)).toBe(u.topHost)
  })

  it('holds a session on one host and address', () => {
    // A person does not hop machines mid-burst. A single foreign address
    // inside an otherwise normal session would be incoherent telemetry.
    const bySession = new Map<string, BaselineEvent[]>()
    for (const e of planBaseline(OPTS)) {
      const l = bySession.get(e.sessionId)
      if (l) l.push(e)
      else bySession.set(e.sessionId, [e])
    }
    const multi = [...bySession.values()].filter((l) => l.length > 1)
    expect(multi.length).toBeGreaterThan(100)
    for (const l of multi) {
      expect(new Set(l.map((e) => e.host)).size).toBe(1)
      expect(new Set(l.map((e) => e.srcIp)).size).toBe(1)
    }
  })

  it('gives a host a stable address across identities and runs', () => {
    const events = planBaseline(OPTS).filter((e) => !e.rare)
    const ipFor = new Map<string, string>()
    for (const e of events) {
      const seen = ipFor.get(e.host)
      if (seen) expect(e.srcIp).toBe(seen)
      else ipFor.set(e.host, e.srcIp)
    }
    expect(ipFor.size).toBeGreaterThan(5)
  })
})

describe('diurnal and weekly shape', () => {
  it('concentrates activity in each identity´s own working hours', () => {
    const s = baselineSummary(planBaseline(OPTS))
    // A flat 24-hour rate would put roughly (workEnd-workStart)/24 — about
    // 40% — in hours. Well above that means the curve is doing its job.
    expect(s.inWorkHours).toBeGreaterThan(0.7)
  })

  it('respects timezone rather than working in UTC', () => {
    // skaur is at +5.5. If the curve were applied in UTC her activity would
    // peak in the wrong local window, which is exactly the kind of error that
    // looks fine in aggregate and wrong per identity.
    const id = identity('skaur')!
    expect(id.utcOffsetHours).toBe(5.5)
    const events = baselineFor(id, OPTS).filter((e) => !e.rare)
    const inHours = events.filter((e) => {
      const h = localHourOf(e.atMs, id.utcOffsetHours)
      return h >= id.workStartHour && h <= id.workEndHour
    })
    expect(inHours.length / events.length).toBeGreaterThan(0.7)
  })

  it('suppresses weekends for identities who do not work them', () => {
    const id = identity('pgarcia')!
    expect(id.weekendWorker).toBe(false)
    const events = baselineFor(id, OPTS)
    const weekend = events.filter((e) => {
      const d = (Math.floor((e.atMs + id.utcOffsetHours * 3600_000) / 86_400_000) + 4) % 7
      return d === 0 || d === 6
    })
    // Four weekend days out of fourteen; a flat rate would give ~29%.
    expect(weekend.length / events.length).toBeLessThan(0.12)
  })

  it('does not leave nights completely empty', () => {
    // A baseline that is flatly zero overnight makes any night-time event
    // maximally anomalous, which is not how real telemetry behaves.
    const id = identity('pgarcia')!
    expect(hourIntensity(id, 3)).toBeGreaterThan(0)
    expect(hourIntensity(id, 3)).toBeLessThan(hourIntensity(id, 12) / 5)
  })

  it('weights a weekend worker´s weekend above an idle one´s', () => {
    const worker = identity('mchen')!
    const idle = identity('pgarcia')!
    expect(worker.weekendWorker).toBe(true)
    expect(dayFactor(worker, 6)).toBeGreaterThan(dayFactor(idle, 6))
    expect(dayFactor(worker, 3)).toBe(1)
    expect(dayFactor(idle, 3)).toBe(1)
  })

  it('dips at lunch rather than holding a plateau', () => {
    // A *local* minimum, compared against its immediate neighbours. Comparing
    // midday against mid-morning instead would fail even with the dip applied,
    // because the diurnal peak near midday is far higher than the 35% dip is
    // deep — the dip shows up as a notch in the peak, not as a drop below the
    // shoulders of the day.
    const id = identity('pgarcia')!
    const span = id.workEndHour - id.workStartHour
    const lunchHour = id.workStartHour + span * 0.45
    const lunch = hourIntensity(id, lunchHour)
    expect(lunch).toBeLessThan(hourIntensity(id, lunchHour - 1.2))
    expect(lunch).toBeLessThan(hourIntensity(id, lunchHour + 1.2))
  })
})

describe('volume spread', () => {
  it('is long-tailed across identities, so detections must normalize per user', () => {
    const s = baselineSummary(planBaseline(OPTS))
    const counts = s.perUser.map((u) => u.events).sort((a, b) => a - b)
    const median = counts[Math.floor(counts.length / 2)]
    const max = counts[counts.length - 1]
    expect(max / median).toBeGreaterThan(2)
  })

  it('scales with eventsPerDay', () => {
    const lo = planBaseline({ ...OPTS, eventsPerDay: 10 }).length
    const hi = planBaseline({ ...OPTS, eventsPerDay: 40 }).length
    expect(hi).toBeGreaterThan(lo * 2.5)
  })
})

describe('the rare-but-legitimate tail', () => {
  it('is present but small', () => {
    // Load-bearing, not decoration: with no tail a model has no
    // false-positive tolerance to calibrate and every anomaly scores maximum.
    const s = baselineSummary(planBaseline(OPTS))
    const share = s.rare / s.events
    expect(share).toBeGreaterThan(0.002)
    expect(share).toBeLessThan(0.06)
  })

  it('covers all three kinds over a long enough window', () => {
    const s = baselineSummary(planBaseline({ ...OPTS, rarity: 0.05 }))
    expect(s.rareByKind['off-hours']).toBeGreaterThan(0)
    expect(s.rareByKind['unfamiliar-host']).toBeGreaterThan(0)
    expect(s.rareByKind['foreign-subnet']).toBeGreaterThan(0)
  })

  it('can be switched off entirely', () => {
    const s = baselineSummary(planBaseline({ ...OPTS, rarity: 0 }))
    expect(s.rare).toBe(0)
  })

  it('draws unfamiliar hosts from the organisation, not thin air', () => {
    const events = planBaseline({ ...OPTS, rarity: 0.08 })
    const known = new Set(ROSTER.flatMap((i) => i.hosts))
    const odd = events.filter((e) => e.rare === 'unfamiliar-host')
    expect(odd.length).toBeGreaterThan(0)
    for (const e of odd) {
      expect(known.has(e.host)).toBe(true)
      expect(identity(e.user)!.hosts).not.toContain(e.host)
    }
  })
})

describe('feeding the synthesis path', () => {
  it('maps onto entity roles without inventing unmodelled activity', () => {
    const ev = planBaseline(OPTS)[0]
    const vals = baselineEntities(ev)
    expect(vals.actor).toBe(ev.user)
    expect(vals.actorEmail).toBe(ev.email)
    expect(vals.sourceHost).toBe(ev.host)
    expect(vals.sourceIp).toBe(ev.srcIp)
    // A baseline knows nothing about processes, files or URIs; asserting them
    // would claim activity it never modelled.
    expect(vals.process).toBeUndefined()
    expect(vals.file).toBeUndefined()
    expect(vals.uri).toBeUndefined()
  })
})

describe('seeded primitives', () => {
  it('zipf favours the head while still reaching the tail', () => {
    const r = rng('zipf-check')
    const items = ['a', 'b', 'c', 'd']
    const counts = new Map(items.map((i) => [i, 0]))
    for (let n = 0; n < 4000; n++) {
      const pick = zipf(r, items)
      counts.set(pick, counts.get(pick)! + 1)
    }
    expect(counts.get('a')!).toBeGreaterThan(counts.get('b')!)
    expect(counts.get('b')!).toBeGreaterThan(counts.get('c')!)
    expect(counts.get('d')!).toBeGreaterThan(0)
  })
})
