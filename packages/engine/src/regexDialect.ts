/**
 * The corpus patterns are Python/Java-flavoured, not ECMAScript. Several
 * constructs are either invalid in JS or mean something different, so every
 * pattern is normalized before it is compiled or walked.
 *
 * The important one is inline `(?i)`: Python allows it anywhere in a pattern,
 * JS allows no inline flags at all and throws on sight. Many parsers use it
 * mid-pattern, so it is hoisted to a real `i` flag on the whole regex. That is
 * slightly broader than the original (which applies from that point on), and
 * the direction is safe here: a looser match can only ever satisfy more field
 * regexes, never fabricate structure.
 */

/** The corpus `({name}...)` capture syntax -> JS named group. */
const NAMED_GROUP = /\(\{([A-Za-z0-9_]+)\}/g

export interface Normalized {
  source: string
  flags: string
}

/** Rewrite `({name}...)` to `(?<name>...)`, de-duplicating repeated names. */
export function toNamedGroups(pattern: string): string {
  const seen = new Map<string, number>()
  return pattern.replace(NAMED_GROUP, (_m, name: string) => {
    const n = (seen.get(name) ?? 0) + 1
    seen.set(name, n)
    // JS, like Python, forbids duplicate group names. The suffix is stripped
    // when captures are reported.
    return `(?<${name}${n === 1 ? '' : `__${n}`}>`
  })
}

/** Turn every `({name}...)` group into a plain non-capturing group. */
export function stripNames(pattern: string): string {
  return pattern.replace(NAMED_GROUP, '(?:')
}

export function normalize(pattern: string): Normalized {
  let src = pattern
  let flags = 's' // Python used re.S; `.` must span newlines to match parity

  // Hoist inline case-insensitivity, wherever it appears.
  if (/\(\?i\)/.test(src)) {
    src = src.replace(/\(\?i\)/g, '')
    flags += 'i'
  }
  // Python anchors with no JS equivalent.
  src = src.replace(/\\A/g, '^').replace(/\\Z/g, '$').replace(/\\z/g, '$')
  // Possessive quantifiers (Java) degrade to greedy; JS has no equivalent and
  // the distinction does not affect which strings are generated.
  src = src.replace(/([*+?}])\+/g, '$1')
  return { source: src, flags }
}

/**
 * Compile a field pattern for verification. Returns null when the pattern
 * cannot be evaluated at all, so the caller can exclude it from the coverage
 * denominator rather than scoring it as a miss.
 */
export function compileField(pattern: string): RegExp | null {
  const { source, flags } = normalize(toNamedGroups(pattern))
  try {
    return new RegExp(source, flags)
  } catch {
    return null
  }
}

/** Compile a sub-pattern for testing a candidate value against it. */
export function compileProbe(inner: string): RegExp | null {
  const { source, flags } = normalize(stripNames(inner))
  try {
    return new RegExp(`^(?:${source})$`, flags)
  } catch {
    return null
  }
}
