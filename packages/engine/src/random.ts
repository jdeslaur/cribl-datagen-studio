/**
 * Seeded pseudo-randomness.
 *
 * Determinism here is a feature, not an accident. A demo has to be
 * reproducible: the same seed must produce the same baseline, so a detection
 * tuned against one run still fires against the next, and a reported oddity
 * can be reproduced rather than hunted.
 *
 * That is a different property from the determinism elsewhere in this engine.
 * `scenarioClocks()` and `variedValue()` are deterministic because they are
 * exactly regular — even spacing, round-robin selection — which is the
 * machine-paced signature an attack detection keys on. What is wanted for a
 * baseline is the opposite: output that is statistically irregular, yet
 * reproducible from a seed. Hence a PRNG rather than a counter.
 *
 * No dependency: `Math.random()` cannot be seeded, and pulling in a PRNG
 * package for thirty lines of arithmetic is not worth the supply-chain
 * surface.
 */

/** FNV-1a. Turns a seed string (or any label) into a 32-bit integer. */
export function hashSeed(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** A seeded uniform [0, 1) generator. */
export type Rng = () => number

/**
 * mulberry32. Small, fast, and good enough for synthetic telemetry — this is
 * not cryptography and must never be used as such.
 */
export function rng(seed: number | string): Rng {
  let a = (typeof seed === 'string' ? hashSeed(seed) : seed) >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Uniform integer in [0, n). */
export function int(r: Rng, n: number): number {
  return Math.floor(r() * n)
}

/** Uniform float in [lo, hi). */
export function float(r: Rng, lo: number, hi: number): number {
  return lo + r() * (hi - lo)
}

/** Standard normal, via Box-Muller. */
export function gaussian(r: Rng): number {
  // r() can return exactly 0, and log(0) is -Infinity; nudge it off the floor.
  const u = 1 - r()
  const v = r()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

/**
 * Log-normal sample with the given median and shape.
 *
 * This is the distribution for "time until the same person does the next
 * thing": mostly short gaps, occasionally a much longer one, never negative.
 * A uniform gap — which is what dividing a window into equal parts gives —
 * has none of those properties and is the clearest tell of generated data.
 */
export function logNormal(r: Rng, median: number, sigma: number): number {
  return median * Math.exp(sigma * gaussian(r))
}

/**
 * Picks from `items` with Zipf-like weights: the first element is chosen most
 * often, each subsequent one roughly `1/(i+1)` as often.
 *
 * Used for an identity's habitual hosts and applications. The point is that
 * the ordering is *stable* for a given identity, so a profile emerges — a
 * uniform pick over the same list would make every host equally normal and
 * leave nothing for a model to learn.
 */
export function zipf<T>(r: Rng, items: readonly T[]): T {
  if (items.length === 0) throw new Error('zipf: empty list')
  const weights = items.map((_, i) => 1 / (i + 1))
  const total = weights.reduce((a, b) => a + b, 0)
  let x = r() * total
  for (let i = 0; i < items.length; i++) {
    x -= weights[i]
    if (x <= 0) return items[i]
  }
  return items[items.length - 1]
}

/** True with probability `p`. */
export function chance(r: Rng, p: number): boolean {
  return r() < p
}
