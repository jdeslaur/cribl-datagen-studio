/**
 * Synthesize a string that satisfies a field pattern.
 *
 * Two phases, mirroring the verified Python implementation:
 *
 *   1. Semantic substitution. Locate each ({name}inner) capture group, try
 *      candidate values for `name`, and keep the first whose value fully
 *      matches `inner`. Splice it in as an escaped literal, wrapped in a
 *      capturing group so branch selection can still tell it carries a value.
 *   2. Structural generation. Walk the resulting regex's AST and emit one
 *      concrete character per node, so literal keys, delimiters and
 *      quantifiers come out verbatim.
 */
import { RegExpParser } from '@eslint-community/regexpp'
import type {
  Alternative,
  CapturingGroup,
  CharacterClass,
  CharacterClassElement,
  Element,
  Group,
  LookaroundAssertion,
  Node,
  Quantifier,
} from '@eslint-community/regexpp/ast'
import { candidates } from './fieldValues'
import { preferredValue, recordOutcome, type EntityContext } from './entities'
import { compileProbe, normalize, stripNames } from './regexDialect'

export const FILL_TOKEN = 'FILLME'

/**
 * Filler for a *required* span sits wherever the pattern demands it, often
 * flush against a literal or a real captured value, and no separator can be
 * invented because the character class may forbid it. So the token carries its
 * own boundary, in whatever form the class permits. Ordered most- to
 * least-preferred; `_` is a word character so it covers \w-style classes.
 */
export const FILL_TOKENS = ['<FILLME>', '[FILLME]', '_FILLME_', '-FILLME-', '.FILLME.', 'FILLME']

const SAFE_POOL = 'abcdefghijklmnopqrstuvwxyz0123456789'
const BROAD_TARGET_LEN = 6
const MAX_REPEAT_EMIT = 24

/** How an alternation resolves when no branch carries a capture group. */
export type BranchPolicy = 'short' | 'content'

export interface SynthOptions {
  variant?: number
  branchPolicy?: BranchPolicy
  /**
   * Whether to fill an *optional* wide span (minimum length zero). Leaving it
   * empty avoids scaffolding jammed against a real value; a few parsers have
   * other patterns that only match when it is non-empty.
   */
  fillOptional?: boolean
  /**
   * Pinned entities and scenario clock. Absent for standalone samples, which
   * are deliberately independent of one another.
   */
  entities?: EntityContext
}

const parser = new RegExpParser()

function parsePattern(source: string, flags: string) {
  return parser.parsePattern(source, 0, source.length, {
    unicode: flags.includes('u'),
    unicodeSets: false,
  })
}

// ---------------------------------------------------------------------------
// ({name}...) group discovery over raw pattern text
// ---------------------------------------------------------------------------

export interface NamedGroup {
  start: number
  end: number
  name: string
  inner: string
}

function skipClass(pat: string, i: number): number {
  let j = i + 1
  if (pat[j] === '^') j++
  if (pat[j] === ']') j++
  while (j < pat.length) {
    if (pat[j] === '\\') { j += 2; continue }
    if (pat[j] === ']') return j + 1
    j++
  }
  return pat.length
}

function matchParen(pat: string, i: number): number {
  let depth = 0
  let j = i
  while (j < pat.length) {
    const c = pat[j]
    if (c === '\\') { j += 2; continue }
    if (c === '[') { j = skipClass(pat, j); continue }
    if (c === '(') depth++
    else if (c === ')') {
      depth--
      if (depth === 0) return j + 1
    }
    j++
  }
  return -1
}

export function findGroups(pat: string): NamedGroup[] {
  const out: NamedGroup[] = []
  let i = 0
  while (i < pat.length) {
    if (pat[i] === '\\') { i += 2; continue }
    if (pat[i] === '[') { i = skipClass(pat, i); continue }
    const m = /^\(\{([A-Za-z0-9_]+)\}/.exec(pat.slice(i))
    if (m) {
      const end = matchParen(pat, i)
      if (end > 0) {
        out.push({ start: i, end, name: m[1], inner: pat.slice(i + m[0].length, end - 1) })
      }
    }
    i++
  }
  return out
}

function escapeLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&')
}

export function substituteSemantics(
  pat: string,
  variant: number,
  entities?: EntityContext,
): { pattern: string; chosen: Record<string, string> } {
  const chosen: Record<string, string> = {}
  return { pattern: substitute(pat, chosen, variant, entities), chosen }
}

function substitute(
  pat: string,
  chosen: Record<string, string>,
  variant: number,
  entities?: EntityContext,
): string {
  const groups = findGroups(pat)
  if (!groups.length) return pat
  // Outermost groups only: they do not overlap, so replacing them
  // right-to-left keeps offsets valid. Replacing a nested group first would
  // invalidate its parent's end offset.
  const outer = groups.filter(
    (g) => !groups.some((o) => o.start <= g.start && g.end <= o.end && (o.start !== g.start || o.end !== g.end)),
  )
  outer.sort((a, b) => b.start - a.start)

  let result = pat
  for (const g of outer) {
    const probe = compileProbe(g.inner)
    let value: string | null = null
    if (probe) {
      // A pinned entity is only a *preferred* candidate: the fullmatch test
      // still gates it, so a narrow group like ({user}Root) cannot be forced.
      // The outcome is recorded so the caller learns which pins actually
      // landed instead of assuming a consistency it did not get.
      const pinned = preferredValue(entities, g.name)
      if (pinned !== undefined) {
        if (probe.test(pinned)) value = pinned
        recordOutcome(entities, g.name, value !== null)
      }
      if (value === null) {
        const atMs = entities?.clock?.atMs
        for (const cand of candidates(g.name, variant, atMs)) {
          if (probe.test(cand)) { value = cand; break }
        }
      }
    }
    let replacement: string
    if (value === null) {
      replacement = `(?:${substitute(g.inner, chosen, variant, entities)})`
    } else {
      chosen[g.name] = value
      // Capturing, so branch selection can see this alternative carries a real
      // value. Otherwise (N/A|({file_name}...)) would prefer the shorter "N/A".
      replacement = `(${escapeLiteral(value)})`
    }
    result = result.slice(0, g.start) + replacement + result.slice(g.end)
  }
  return result
}

// ---------------------------------------------------------------------------
// ReDoS guard
// ---------------------------------------------------------------------------

const REDOS_OUTER = 20
const REDOS_INNER = 8

function quantMax(q: Quantifier): number {
  return q.max === Infinity ? Number.MAX_SAFE_INTEGER : q.max
}

function hasLargeRepeat(node: Node): boolean {
  let found = false
  walk(node, (n) => {
    if (n.type === 'Quantifier' && quantMax(n) > REDOS_INNER) found = true
  })
  return found
}

/**
 * A few published patterns backtrack catastrophically, e.g.
 *   ,THREAT,([^,]{0,2000}.){55}({host}[^,]{1,2000}),
 * Splitting a subject across 55 variable-length groups is astronomically
 * ambiguous. The outer threshold is high so merely nested-but-bounded patterns
 * like ("[^,]+,){0,10} -- common and fast, because literal anchors constrain
 * them -- are not rejected.
 */
export function redosRisk(pattern: string): boolean {
  const { source, flags } = normalize(stripNames(pattern))
  let ast
  try { ast = parsePattern(source, flags) } catch { return false }
  let risky = false
  walk(ast, (n) => {
    if (n.type === 'Quantifier' && quantMax(n) >= REDOS_OUTER && hasLargeRepeat(n.element)) {
      risky = true
    }
  })
  return risky
}

function walk(node: Node, visit: (n: Node) => void): void {
  visit(node)
  const anyNode = node as unknown as { alternatives?: Node[]; elements?: Node[]; element?: Node }
  for (const child of anyNode.alternatives ?? []) walk(child, visit)
  for (const child of anyNode.elements ?? []) walk(child, visit)
  if (anyNode.element) walk(anyNode.element, visit)
}

// ---------------------------------------------------------------------------
// Structural generation
// ---------------------------------------------------------------------------

interface Ctx {
  refs: Map<number, string>
  policy: BranchPolicy
  fillOptional: boolean
}

export function generate(pattern: string, opts: SynthOptions = {}): string {
  const { source, flags } = normalize(pattern)
  const ast = parsePattern(source, flags)
  const ctx: Ctx = {
    refs: new Map(),
    policy: opts.branchPolicy ?? 'short',
    fillOptional: opts.fillOptional ?? false,
  }
  return emitAlternatives(ast.alternatives, ctx, '')
}

function emitAlternatives(alts: Alternative[], ctx: Ctx, tail: string): string {
  if (alts.length === 1) return emitElements(alts[0].elements, ctx, tail)
  return pickBranch(alts, ctx, tail)
}

function emitElements(elements: Element[], ctx: Ctx, tail: string): string {
  const out: string[] = []
  let t = tail
  for (const el of elements) {
    const piece = emitElement(el, ctx, t)
    out.push(piece)
    if (piece) t = piece[piece.length - 1]
  }
  return out.join('')
}

function emitElement(el: Element, ctx: Ctx, tail: string): string {
  switch (el.type) {
    case 'Character':
      return String.fromCodePoint(el.value)
    case 'CharacterSet':
      return pickFromSet(el)
    case 'CharacterClass':
      return pickFromClass(el)
    case 'Quantifier':
      return emitQuantifier(el, ctx, tail)
    case 'Group':
      return emitAlternatives((el as Group).alternatives, ctx, tail)
    case 'CapturingGroup': {
      const g = el as CapturingGroup
      const text = emitAlternatives(g.alternatives, ctx, tail)
      ctx.refs.set(g.start, text)
      if (g.name) ctx.refs.set(-1, text)
      return text
    }
    case 'Assertion': {
      // Anchors contribute nothing. Lookaround is not regular: emit nothing and
      // let verification catch a miss rather than guessing.
      const a = el as LookaroundAssertion
      if (a.kind === 'lookahead' || a.kind === 'lookbehind') return ''
      return ''
    }
    case 'Backreference': {
      // A named backreference can resolve to several groups across alternatives.
      const r = el.resolved
      const target = Array.isArray(r) ? r[0] : r
      return target ? ctx.refs.get(target.start) ?? '' : ''
    }
    default:
      return ''
  }
}

function pickBranch(alts: Alternative[], ctx: Ctx, tail: string): string {
  const rendered = alts.map((a) => ({
    alt: a,
    text: emitElements(a.elements, ctx, tail),
    hasGroup: altHasCapture(a),
  }))
  const withGroup = rendered.filter((r) => r.text && r.hasGroup)
  if (withGroup.length) return withGroup[0].text
  if (ctx.policy === 'content') {
    const nonEmpty = rendered.find((r) => r.text)
    return nonEmpty ? nonEmpty.text : rendered[0].text
  }
  // Shortest, including empty: patterns commonly end with an alternation like
  // (\s{1,100}\w+=|\s{0,100}$) whose second branch is just an anchor, and
  // preferring non-empty output there emits meaningless scaffolding.
  return rendered.reduce((a, b) => (b.text.length < a.text.length ? b : a)).text
}

function altHasCapture(alt: Alternative): boolean {
  let found = false
  walk(alt, (n) => {
    if (n.type === 'CapturingGroup') found = true
  })
  return found
}

function emitQuantifier(q: Quantifier, ctx: Ctx, tail: string): string {
  const one = emitElement(q.element, ctx, tail)
  if (!one) return ''
  const lo = q.min
  const hi = quantMax(q)

  if (lo === 0 && /^\s+$/.test(one)) {
    // Optional whitespace. A single space after a separator reads like real log
    // text; anywhere else (e.g. before a closing quote) emit none.
    return ':,=|;'.includes(tail) ? ' ' : ''
  }

  const singleChar =
    q.element.type === 'CharacterClass' ||
    q.element.type === 'CharacterSet'

  if (lo === 0 && singleChar && isWide(q.element) && !ctx.fillOptional) {
    // The pattern permits zero characters, so emit zero. Filling it produced
    // scaffolding with no delimiter jammed against a real value.
    return ''
  }

  if (singleChar && hi > lo) {
    if (isWide(q.element)) {
      const filled = fillText(q.element, lo, hi)
      if (filled !== null) return filled
      const target = Math.min(hi, Math.max(lo, BROAD_TARGET_LEN))
      return one.repeat(Math.min(target, MAX_REPEAT_EMIT))
    }
    return one.repeat(Math.min(Math.max(lo, 1), MAX_REPEAT_EMIT))
  }

  const target = Math.min(lo === 0 ? 0 : lo, MAX_REPEAT_EMIT)
  if (target === 0) return ''
  return one.repeat(target)
}

// ---------------------------------------------------------------------------
// Character class handling
// ---------------------------------------------------------------------------

type CharNode = CharacterClass | { type: 'CharacterSet'; kind: string; negate?: boolean }

function isWide(el: Element | CharacterClassElement): boolean {
  if (el.type === 'CharacterSet') {
    if (el.kind === 'any') return true
    const negate = 'negate' in el ? Boolean(el.negate) : false
    // \w spans letters and digits, so it is wide on its own. \D and \S are
    // wide because they are large complements; \d and \s are not.
    if (el.kind === 'word') return true
    if (el.kind === 'digit' || el.kind === 'space') return negate
    return false
  }
  if (el.type === 'CharacterClass') {
    if (el.negate) return true
    for (const e of el.elements) {
      if (e.type === 'CharacterClassRange' && e.max.value - e.min.value > 8) return true
      // `.` is not a valid class member, so only the escape kinds appear here.
      if (e.type === 'CharacterSet' && e.kind === 'word') return true
    }
  }
  return false
}

function setAllows(kind: string, negate: boolean, ch: string): boolean {
  const isDigit = /[0-9]/.test(ch)
  const isWord = /[A-Za-z0-9_]/.test(ch)
  const isSpace = /\s/.test(ch)
  let hit: boolean
  switch (kind) {
    case 'any': return ch !== '\n'
    case 'digit': hit = isDigit; break
    case 'word': hit = isWord; break
    case 'space': hit = isSpace; break
    default: return false
  }
  return negate ? !hit : hit
}

function allows(el: Element | CharacterClassElement, ch: string): boolean {
  if (el.type === 'CharacterSet') {
    return setAllows(el.kind, !!(el as { negate?: boolean }).negate, ch)
  }
  if (el.type !== 'CharacterClass') return false
  const cp = ch.codePointAt(0)!
  let hit = false
  for (const e of el.elements) {
    if (e.type === 'Character' && e.value === cp) hit = true
    else if (e.type === 'CharacterClassRange' && cp >= e.min.value && cp <= e.max.value) hit = true
    else if (e.type === 'CharacterSet' && setAllows(e.kind, !!(e as { negate?: boolean }).negate, ch)) hit = true
  }
  return el.negate ? !hit : hit
}

/**
 * Filler for an uncaptured wide class. The parser constrains this position but
 * says nothing about its contents, so no tool can recover it. A recognisable
 * token lets the human finishing the sample see exactly what to replace, and it
 * still satisfies the pattern, so the sample stays valid meanwhile.
 */
function fillText(el: Element, lo: number, hi: number): string | null {
  for (const token of FILL_TOKENS) {
    if (lo <= token.length && token.length <= hi && [...token].every((c) => allows(el, c))) {
      return token
    }
  }
  return null
}

const CATEGORY_PICK: Record<string, string> = {
  digit: '4',
  word: 'a',
  // \W is overwhelmingly a field separator in these parsers (\Wsuser=), so a
  // space reads far better than punctuation.
  space: ' ',
}

function pickFromSet(el: { kind: string; negate?: boolean }): string {
  if (el.kind === 'any') return 'x'
  if (!el.negate) return CATEGORY_PICK[el.kind] ?? 'x'
  switch (el.kind) {
    case 'digit': return 'a'
    case 'word': return ' '
    case 'space': return 'a'
    default: return 'x'
  }
}

function pickFromClass(el: CharacterClass): string {
  if (el.negate) {
    const banned = new Set<string>()
    for (const e of el.elements) {
      if (e.type === 'Character') banned.add(String.fromCodePoint(e.value))
      else if (e.type === 'CharacterClassRange') {
        for (let c = e.min.value; c <= Math.min(e.max.value, e.min.value + 128); c++) {
          banned.add(String.fromCodePoint(c))
        }
      } else if (e.type === 'CharacterSet') {
        const pool = e.kind === 'digit' ? '0123456789'
          : e.kind === 'word' ? 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_'
          : e.kind === 'space' ? ' \t\r\n\f\v' : ''
        for (const c of pool) banned.add(c)
      }
    }
    // A class that excludes all word characters is acting as a separator.
    if (!banned.has(' ') && [...'abz049_'].every((c) => banned.has(c))) return ' '
    for (const c of SAFE_POOL + '-_.') if (!banned.has(c)) return c
    for (let i = 33; i < 127; i++) {
      const c = String.fromCharCode(i)
      if (!banned.has(c)) return c
    }
    return 'x'
  }
  const picks: string[] = []
  for (const e of el.elements) {
    if (e.type === 'Character') picks.push(String.fromCodePoint(e.value))
    else if (e.type === 'CharacterClassRange') {
      for (let c = e.min.value; c <= Math.min(e.max.value, e.min.value + 64); c++) {
        picks.push(String.fromCodePoint(c))
      }
    } else if (e.type === 'CharacterSet') {
      const p = CATEGORY_PICK[e.kind]
      if (p) picks.push(p)
    }
  }
  for (const c of picks) if (/[A-Za-z0-9]/.test(c)) return c
  return picks[0] ?? 'x'
}

/** Build one concrete substring satisfying a single field regex. */
export function synthFragment(
  fieldPattern: string,
  opts: SynthOptions = {},
): { fragment: string | null; chosen: Record<string, string>; reason?: string } {
  const pat = fieldPattern.trim()
  if (!pat) return { fragment: null, chosen: {}, reason: 'empty' }
  if (redosRisk(pat)) {
    return { fragment: null, chosen: {}, reason: 'redos risk (nested quantifier)' }
  }
  try {
    const { pattern, chosen } = substituteSemantics(pat, opts.variant ?? 0, opts.entities)
    return { fragment: generate(pattern, opts), chosen }
  } catch (e) {
    return { fragment: null, chosen: {}, reason: `generate: ${(e as Error).message}` }
  }
}

export type { CharNode }
