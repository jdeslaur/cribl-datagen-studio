/**
 * Behavioural baseline generation.
 *
 * Produces the continuously-running "normal" that an attack scenario is
 * anomalous relative to. The hard requirement is NOT that the output look
 * random — it is that the output be *learnable*: each identity has to have a
 * recognisable habit a UEBA model can profile, while the stream as a whole
 * has to be statistically irregular enough not to read as generated.
 *
 * Those two pull in opposite directions, and getting either wrong ruins the
 * demo in a different way:
 *
 *   - Too regular (the mistake the attack generator makes on purpose): even
 *     spacing and round-robin values. Machine-paced. Reads as a bot.
 *   - Too random: every host, hour and volume equally likely. Now nothing is
 *     normal, so nothing can be anomalous, and the attack burst does not
 *     stand out either.
 *
 * So the variance here is *structured*. Five layers, in order of how badly
 * each one gives the game away if omitted:
 *
 *   1. A diurnal and weekly intensity curve, per identity, in that
 *      identity's own timezone. A flat 24-hour rate is the single most
 *      obvious tell.
 *   2. Session clustering. Activity arrives in bursts — a person does several
 *      things in a few minutes, then nothing for an hour. Modelled as a
 *      Neyman-Scott cluster process: session starts are drawn from the
 *      intensity curve, and each session emits a short run of events with
 *      log-normal gaps. Uniform gaps would be wrong even at the right rate.
 *   3. Stable per-identity preferences, drawn with Zipf weights from a fixed
 *      profile in `roster.ts`. This is the layer that makes a baseline a
 *      baseline rather than noise.
 *   4. Long-tailed volume across identities, so a detection has to normalize
 *      per identity rather than against a global mean.
 *   5. A rare-but-legitimate tail: the occasional off-hours login, unfamiliar
 *      host, or foreign subnet. Counter-intuitive but load-bearing — without
 *      it the model has no false-positive tolerance to calibrate, every
 *      anomaly scores maximum, and a reviewer cannot distinguish real signal
 *      from a model that alarms at everything.
 *
 * Everything is seeded (see `random.ts`), so a run is reproducible. Each
 * identity's stream is seeded from `${seed}:${user}` rather than from a single
 * shared generator, which has a property worth keeping: adding, removing or
 * reordering an identity in the roster does not change anybody else's output.
 */
import { ROSTER, unfamiliarHosts, type Identity } from './roster'
import { chance, float, hashSeed, int, logNormal, rng, zipf, type Rng } from './random'
import type { EntityValues } from './entities'

const HOUR_MS = 3600_000
const DAY_MS = 86_400_000

/** Why an event sits outside its identity's usual pattern, while still being legitimate. */
export type RareKind = 'off-hours' | 'unfamiliar-host' | 'foreign-subnet'

export interface BaselineEvent {
  /** Event time, epoch milliseconds. */
  atMs: number
  user: string
  email: string
  department: string
  host: string
  srcIp: string
  app: string
  /** Groups events that belong to one burst of activity. */
  sessionId: string
  /**
   * Set only on the rare-but-legitimate tail. A detection should mostly NOT
   * alert on these; they exist so that "unusual" has a measured false-positive
   * rate rather than being synonymous with "attack".
   */
  rare?: RareKind
}

export interface BaselineOptions {
  /** Anything; the same string reproduces the same baseline exactly. */
  seed: string
  /** Window start, epoch milliseconds. */
  fromMs: number
  /** Window end, epoch milliseconds. */
  toMs: number
  /**
   * Mean events per *working* day for a typical identity (`volume` 1.0).
   * Weekend suppression is handled by the intensity curve, so this stays a
   * per-working-day figure rather than drifting with window length.
   */
  eventsPerDay?: number
  /** Defaults to the whole roster. */
  identities?: readonly Identity[]
  /** Share of sessions drawn from the rare tail. Default 2%. */
  rarity?: number
}

/** Mean number of events in one session. */
const SESSION_MEAN = 3.4
/** Median gap between events inside a session, seconds. */
const INTRA_SESSION_MEDIAN_SEC = 48
/** Spread of those gaps. Higher = heavier tail. */
const INTRA_SESSION_SIGMA = 0.95
/**
 * Weekend activity as a fraction of a weekday, for someone who does not work
 * weekends. Not zero: people check mail on a Sunday, and a baseline that is
 * flatly empty at weekends makes any weekend event maximally anomalous.
 */
const WEEKEND_IDLE_FRACTION = 0.1
/** And for someone who does. */
const WEEKEND_WORKER_FRACTION = 0.55
/** Floor on the hourly curve, so nights are quiet rather than empty. */
const NIGHT_FLOOR = 0.03

/** Local wall-clock hour (fractional) for an instant, in an identity's zone. */
function localHour(atMs: number, offsetHours: number): number {
  const shifted = atMs + offsetHours * HOUR_MS
  return ((shifted % DAY_MS) + DAY_MS) % DAY_MS / HOUR_MS
}

/** Local day of week, 0 = Sunday. Epoch (1970-01-01) was a Thursday. */
function localDayOfWeek(atMs: number, offsetHours: number): number {
  const shifted = atMs + offsetHours * HOUR_MS
  return (Math.floor(shifted / DAY_MS) + 4) % 7
}

/**
 * How active `id` is at a given local hour, in [NIGHT_FLOOR, 1].
 *
 * A Gaussian bump across the working day with a dip at lunch. Smooth rather
 * than a step function, because a hard on/off at 09:00 is itself a tell.
 */
export function hourIntensity(id: Identity, hour: number): number {
  const mid = (id.workStartHour + id.workEndHour) / 2
  const span = Math.max(1, id.workEndHour - id.workStartHour)
  const sigma = span / 3.2

  // Nearest image of `hour`, so 23:30 is close to a 00:30 shift start rather
  // than 23 hours away from it.
  const candidates = [hour - 24, hour, hour + 24]
  const delta = candidates.reduce((best, h) => (Math.abs(h - mid) < Math.abs(best - mid) ? h : best))

  const bump = Math.exp(-0.5 * ((delta - mid) / sigma) ** 2)
  const lunchHour = id.workStartHour + span * 0.45
  const lunchDip = 0.35 * Math.exp(-0.5 * ((delta - lunchHour) / 0.55) ** 2)

  return Math.max(NIGHT_FLOOR, bump * (1 - lunchDip))
}

/** Weekly factor: weekends suppressed unless this identity works them. */
export function dayFactor(id: Identity, dayOfWeek: number): number {
  const weekend = dayOfWeek === 0 || dayOfWeek === 6
  if (!weekend) return 1
  return id.weekendWorker ? WEEKEND_WORKER_FRACTION : WEEKEND_IDLE_FRACTION
}

/**
 * Canonical subnet per host: the subnet of the first identity in roster order
 * that uses it.
 *
 * A host's address is a property of the *host*, not of whoever is logged in.
 * Several hosts are shared — `bld-ci-02` appears under three identities in
 * three different subnets — so deriving the address from the acting identity's
 * subnet gave one machine three addresses depending on who used it. That is
 * not merely untidy: a source address that moves per user destroys the very
 * host-to-address association a UEBA model would otherwise learn, and would
 * make ordinary shared-infrastructure access look like travel.
 *
 * An identity's own `subnet` still decides the address of the hosts they are
 * first to claim, which is what makes departments cluster into ranges.
 */
const HOST_SUBNET: Map<string, string> = (() => {
  const m = new Map<string, string>()
  for (const id of ROSTER) {
    for (const h of id.hosts) if (!m.has(h)) m.set(h, id.subnet)
  }
  return m
})()

/**
 * A stable source address for a host.
 *
 * Derived from the host name rather than drawn per event, because a host's
 * address is exactly the kind of thing a model treats as part of the profile.
 * Re-rolling it per event would make every event look like a new location.
 *
 * `override` is for the `foreign-subnet` rare case, where the same machine
 * genuinely reaches the network by another path — a hotel or VPN egress.
 */
function hostIp(host: string, override?: string): string {
  const subnet = override ?? HOST_SUBNET.get(host) ?? '10.0.0'
  // 1-254, avoiding .0 and .255.
  return `${subnet}.${(hashSeed(host) % 254) + 1}`
}

/** Subnets that are plausible for the org but not an identity's usual one. */
const FOREIGN_SUBNETS = ['198.51.100', '203.0.113', '192.0.2']

interface Bucket {
  startMs: number
  weight: number
}

/** Hour-by-hour intensity across the window, for one identity. */
function buckets(id: Identity, fromMs: number, toMs: number): Bucket[] {
  const out: Bucket[] = []
  const start = Math.floor(fromMs / HOUR_MS) * HOUR_MS
  for (let t = start; t < toMs; t += HOUR_MS) {
    if (t + HOUR_MS <= fromMs) continue
    const w =
      hourIntensity(id, localHour(t, id.utcOffsetHours)) *
      dayFactor(id, localDayOfWeek(t, id.utcOffsetHours))
    out.push({ startMs: t, weight: w })
  }
  return out
}

/** Picks a bucket with probability proportional to its weight. */
function pickBucket(r: Rng, bs: Bucket[], total: number): Bucket {
  let x = r() * total
  for (const b of bs) {
    x -= b.weight
    if (x <= 0) return b
  }
  return bs[bs.length - 1]
}

/**
 * Generates one identity's events across the window.
 *
 * Exported so a caller can regenerate a single identity — e.g. to extend one
 * account's history — without recomputing the whole roster.
 */
export function baselineFor(id: Identity, opts: BaselineOptions): BaselineEvent[] {
  const { seed, fromMs, toMs } = opts
  const eventsPerDay = opts.eventsPerDay ?? 40
  const rarity = opts.rarity ?? 0.02

  if (toMs <= fromMs) return []

  const r = rng(`${seed}:${id.user}`)
  const bs = buckets(id, fromMs, toMs)
  if (!bs.length) return []

  const totalWeight = bs.reduce((a, b) => a + b.weight, 0)

  // Expected events = per-working-day rate x this identity's volume x the
  // window's worth of working days. Deriving working days from the day factors
  // (rather than from the raw span) is what keeps `eventsPerDay` meaning
  // "per working day" instead of silently averaging weekends in.
  const workingDays = bs.reduce((a, b) => a + dayFactor(id, localDayOfWeek(b.startMs, id.utcOffsetHours)), 0) / 24
  const targetEvents = eventsPerDay * id.volume * workingDays
  const sessions = Math.max(1, Math.round(targetEvents / SESSION_MEAN))

  const out: BaselineEvent[] = []

  for (let s = 0; s < sessions; s++) {
    const bucket = pickBucket(r, bs, totalWeight)
    let startMs = bucket.startMs + Math.floor(r() * HOUR_MS)

    // One rare attribute per session at most. Choosing per session rather than
    // per event matters: a person who logs in from a hotel does everything
    // from that hotel, so a single event with a foreign address inside an
    // otherwise-normal session would be incoherent.
    let rare: RareKind | undefined
    if (chance(r, rarity)) {
      rare = (['off-hours', 'unfamiliar-host', 'foreign-subnet'] as const)[int(r, 3)]
    }

    let host = zipf(r, id.hosts)
    let subnet: string | undefined

    if (rare === 'off-hours') {
      // Move the session into the small hours of the same local day.
      const h = localHour(startMs, id.utcOffsetHours)
      const shift = float(r, 2, 5) - h
      startMs += shift * HOUR_MS
    } else if (rare === 'unfamiliar-host') {
      const others = unfamiliarHosts(id)
      if (others.length) host = others[int(r, others.length)]
      else rare = undefined
    } else if (rare === 'foreign-subnet') {
      subnet = FOREIGN_SUBNETS[int(r, FOREIGN_SUBNETS.length)]
    }

    const sessionId = `${id.user}-${startMs.toString(36)}`
    const srcIp = hostIp(host, subnet)

    // Session length: geometric, so most sessions are short and a few run long.
    const n = 1 + Math.floor(-Math.log(1 - r()) * (SESSION_MEAN - 1))

    let t = startMs
    for (let k = 0; k < n; k++) {
      if (t >= fromMs && t < toMs) {
        out.push({
          atMs: Math.round(t),
          user: id.user,
          email: id.email,
          department: id.department,
          host,
          srcIp,
          // App varies within a session — people switch tools; host does not.
          app: zipf(r, id.apps),
          sessionId,
          ...(rare ? { rare } : {}),
        })
      }
      t += logNormal(r, INTRA_SESSION_MEDIAN_SEC, INTRA_SESSION_SIGMA) * 1000
    }
  }

  return out.sort((a, b) => a.atMs - b.atMs)
}

/** Generates the whole roster's baseline, in time order. */
export function planBaseline(opts: BaselineOptions): BaselineEvent[] {
  const ids = opts.identities ?? ROSTER
  const all = ids.flatMap((id) => baselineFor(id, opts))
  return all.sort((a, b) => a.atMs - b.atMs)
}

/**
 * Maps a baseline event onto the engine's entity roles, so it can be rendered
 * into a real vendor log line by the existing `buildLine` path.
 *
 * Only the roles a baseline genuinely knows about are set. Leaving `process`,
 * `file` and `uri` unset is deliberate — inventing them would assert activity
 * the baseline never modelled, and `entityReport()` already distinguishes
 * "not applied" from "applied".
 */
export function baselineEntities(ev: BaselineEvent): EntityValues {
  return {
    actor: ev.user,
    actorEmail: ev.email,
    sourceHost: ev.host,
    sourceIp: ev.srcIp,
  }
}

export interface BaselineSummary {
  events: number
  identities: number
  sessions: number
  rare: number
  rareByKind: Record<RareKind, number>
  /** Share of events falling inside the actor's own working hours. */
  inWorkHours: number
  /** Coefficient of variation of inter-event gaps: >1 means clustered. */
  gapCv: number
  perUser: { user: string; events: number; topHost: string; hostShare: number }[]
}

/**
 * Descriptive statistics, for tests and for showing an operator what was
 * actually produced rather than asserting it is realistic.
 */
export function baselineSummary(
  events: BaselineEvent[],
  ids: readonly Identity[] = ROSTER,
): BaselineSummary {
  const byUser = new Map<string, BaselineEvent[]>()
  for (const e of events) {
    const list = byUser.get(e.user)
    if (list) list.push(e)
    else byUser.set(e.user, [e])
  }

  const rareByKind: Record<RareKind, number> = {
    'off-hours': 0,
    'unfamiliar-host': 0,
    'foreign-subnet': 0,
  }
  let rare = 0
  let inWork = 0

  const idOf = new Map(ids.map((i) => [i.user, i]))
  for (const e of events) {
    if (e.rare) {
      rare++
      rareByKind[e.rare]++
    }
    const id = idOf.get(e.user)
    if (id) {
      const h = localHour(e.atMs, id.utcOffsetHours)
      if (h >= id.workStartHour && h <= id.workEndHour) inWork++
    }
  }

  // Gap variability is measured per identity, then averaged. Pooling every
  // identity's events first would mix 20-odd independent streams and wash the
  // clustering out.
  const cvs: number[] = []
  for (const list of byUser.values()) {
    if (list.length < 3) continue
    const gaps: number[] = []
    for (let i = 1; i < list.length; i++) gaps.push(list[i].atMs - list[i - 1].atMs)
    const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length
    if (mean <= 0) continue
    const varr = gaps.reduce((a, g) => a + (g - mean) ** 2, 0) / gaps.length
    cvs.push(Math.sqrt(varr) / mean)
  }

  const perUser = [...byUser.entries()]
    .map(([user, list]) => {
      const counts = new Map<string, number>()
      for (const e of list) counts.set(e.host, (counts.get(e.host) ?? 0) + 1)
      const [topHost, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]
      return { user, events: list.length, topHost, hostShare: n / list.length }
    })
    .sort((a, b) => b.events - a.events)

  return {
    events: events.length,
    identities: byUser.size,
    sessions: new Set(events.map((e) => e.sessionId)).size,
    rare,
    rareByKind,
    inWorkHours: events.length ? inWork / events.length : 0,
    gapCv: cvs.length ? cvs.reduce((a, b) => a + b, 0) / cvs.length : 0,
    perUser,
  }
}
