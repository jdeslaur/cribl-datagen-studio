/**
 * Strategies, ranking and verification.
 *
 * Correctness model: `Conditions` are mandatory substring checks, while
 * `Fields` regexes are applied opportunistically (one that does not match
 * simply extracts nothing). So a line is *valid* if it satisfies every
 * condition, and its *quality* is the fraction of field regexes that also
 * match. Both are reported rather than assumed.
 */
import type { Evaluation, ParserDef, WireFormat } from './types'
import type { EntityContext } from './entities'
import { compileField } from './regexDialect'
import {
  FILL_TOKEN,
  findGroups,
  generate as generateString,
  redosRisk,
  substituteSemantics,
  synthFragment,
  type BranchPolicy,
  type SynthOptions,
} from './synth'
import {
  SEPARATOR_STYLES,
  coerce,
  conditionMembers,
  hasJsonKeys,
  insert,
  keysIn,
  literalMembers,
  pathFor,
  serialize,
  type TreeNode,
} from './jsonTree'
import { stripNames } from './regexDialect'

export const PLACEHOLDER = 'placeholder'

interface Compiled {
  pattern: string
  rx: RegExp
}

interface Unevaluable {
  pattern: string
  reason: string
}

function compileFields(patterns: string[]): { safe: Compiled[]; unevaluable: Unevaluable[] } {
  const safe: Compiled[] = []
  const unevaluable: Unevaluable[] = []
  for (const p of patterns) {
    if (!p.trim()) continue
    if (redosRisk(p)) {
      unevaluable.push({ pattern: p, reason: 'redos risk (nested quantifier)' })
      continue
    }
    const rx = compileField(p)
    if (rx) safe.push({ pattern: p, rx })
    else unevaluable.push({ pattern: p, reason: 'uncompilable in this regex dialect' })
  }
  return { safe, unevaluable }
}

const JSON_MEMBER = /^\s*\\?"([^"\\]+)\\?"\s*:/
const KV_PAIR = /^\s*\^?([A-Za-z_][\w.\-]*)\s*=/

function classify(pattern: string, fragment: string): { kind: 'json' | 'kv' | 'raw'; anchor: string } {
  let m = JSON_MEMBER.exec(fragment)
  if (m) return { kind: 'json', anchor: m[1] }
  m = KV_PAIR.exec(fragment)
  if (m) return { kind: 'kv', anchor: m[1] }
  const p = pattern.replace(/^\^+/, '')
  m = JSON_MEMBER.exec(p)
  if (m) return { kind: 'json', anchor: m[1] }
  m = KV_PAIR.exec(p)
  if (m) return { kind: 'kv', anchor: m[1] }
  return { kind: 'raw', anchor: fragment.slice(0, 16) }
}

/**
 * Collapse embedded newlines so one event stays on one line. HOCON
 * triple-quoted strings can span lines, so a pattern may contain a newline,
 * which would otherwise split a single event across two lines in a
 * line-oriented datagen file and break both halves.
 */
export function sanitize(line: string): string {
  return (line ?? '').replace(/[\r\n\t]+/g, ' ').trim()
}

function fragments(
  patterns: string[],
  score: (s: string) => number,
  treeMode: boolean,
  opts: SynthOptions,
) {
  const cands: { pattern: string; fragment: string }[] = []
  const skipped: Unevaluable[] = []
  for (const pat of patterns) {
    const { fragment, reason } = synthFragment(pat, opts)
    if (fragment === null) {
      skipped.push({ pattern: pat, reason: reason ?? 'unknown' })
      continue
    }
    cands.push({ pattern: pat, fragment })
  }

  // Bucket by anchor so several regexes probing one key do not become several
  // duplicate members. Within a bucket keep the best-scoring fragment.
  const buckets = new Map<string, { pattern: string; fragment: string }[]>()
  for (const c of cands) {
    const { kind: k0, anchor } = classify(c.pattern, c.fragment)
    const kind = treeMode && k0 === 'json' ? 'raw' : k0
    const key = `${kind}\u0000${anchor}`
    const arr = buckets.get(key)
    if (arr) arr.push(c)
    else buckets.set(key, [c])
  }

  const members: string[] = []
  const kvs: string[] = []
  const raws: string[] = []
  for (const [key, group] of buckets) {
    const kind = key.split('\u0000')[0]
    const best = group.reduce((a, b) => (score(b.fragment) > score(a.fragment) ? b : a)).fragment
    if (kind === 'json') members.push(best.trim().replace(/,$/, '').trim())
    else if (kind === 'kv') kvs.push(best.trim())
    else raws.push(best.trim())
  }
  return { members, kvs, raws, skipped }
}

interface Assembled {
  line: string
  injected: string[]
  skipped: Unevaluable[]
  realism: number
}

/** Concatenate fragments. Works well for key=value and syslog. */
function assembleFlat(
  def: ParserDef, pats: string[], score: (s: string) => number, opts: SynthOptions, realism: number,
): Assembled {
  const { members, kvs, raws, skipped } = fragments(pats, score, false, opts)
  const injected: string[] = []
  const render = () => {
    const body = members.length ? `{${members.join(',')}}` : ''
    const prefix = [...raws, ...kvs].join(' ').trim()
    return prefix && body ? `${prefix} ${body}` : prefix || body
  }
  let line = render()
  def.conditions.forEach((cond, i) => {
    if (!cond || line.includes(cond)) return
    injected.push(cond)
    if (/^\s*\\?"[^"]+\\?"\s*:\s*$/.test(cond)) members.push(`${cond.trim()} "${PLACEHOLDER}"`)
    else if (/^"[^":]*"$/.test(cond) && members.length) members.push(`"context_${i}": ${cond}`)
    else if (/^[\w.\-]+\s*=\s*\S*$/.test(cond)) kvs.push(cond)
    else raws.push(cond)
    line = render()
  })
  return { line, injected, skipped, realism }
}

/** Build a real object tree from inferred key paths, then serialize. */
function assembleTree(
  def: ParserDef, jsonPats: string[], allPats: string[],
  score: (s: string) => number, opts: SynthOptions, realism: number,
): Assembled {
  const jsonSet = new Set(jsonPats)
  const others = allPats.filter((p) => !jsonSet.has(p))
  const { kvs, raws, skipped } = fragments(others, score, true, opts)
  const injected: string[] = []
  const tree: TreeNode = {}

  for (const pat of jsonPats) {
    for (const [path, value] of treeMembers(pat, opts.variant ?? 0, opts.entities)) {
      insert(tree, path, coerce(value))
    }
    for (const [path, value] of literalMembers(pat)) {
      insert(tree, path, coerce(value))
    }
  }
  // Conditions pin exact key/value pairs and are authoritative over anything a
  // field regex guessed.
  const { pinned, keysOnly } = conditionMembers(def.conditions)
  for (const p of pinned) insert(tree, p.path, coerce(p.value), true)
  for (const k of keysOnly) {
    if (!(k.path[0] in tree)) { insert(tree, k.path, PLACEHOLDER); injected.push(k.condition) }
  }

  const render = () => {
    const prefix = [...raws, ...kvs].join(' ').trim()
    let best = ''
    let bestScore = -1
    for (const style of SEPARATOR_STYLES) {
      const body = serialize(tree, style)
      const cand = prefix ? `${prefix} ${body}` : body
      const s = score(cand) + def.conditions.filter((c) => c && cand.includes(c)).length
      if (s > bestScore) { best = cand; bestScore = s }
    }
    return best
  }

  let line = render()
  def.conditions.forEach((cond, i) => {
    if (!cond || line.includes(cond)) return
    injected.push(cond)
    const m = /^\s*\\?"([^"]+)\\?"\s*:\s*$/.exec(cond)
    if (m) insert(tree, [m[1]], PLACEHOLDER)
    else if (/^"[^":]*"$/.test(cond)) insert(tree, [`context_${i}`], cond.replace(/^"|"$/g, ''))
    else raws.push(cond)
    line = render()
  })
  return { line, injected, skipped, realism }
}

function treeMembers(pattern: string, variant: number, entities?: EntityContext): [string[], string][] {
  const out: [string[], string][] = []
  let groups: ReturnType<typeof findGroups>
  let chosen: Record<string, string>
  try {
    groups = findGroups(pattern)
    chosen = substituteSemantics(pattern, variant, entities).chosen
  } catch {
    return out
  }
  for (const g of groups) {
    const path = pathFor(pattern, g.start)
    if (!path) continue
    let value = chosen[g.name]
    if (value === undefined) {
      try { value = generateString(stripNames(g.inner)) } catch { continue }
    }
    out.push([path, value])
  }
  return out
}

const CEF_PIPES = /\|[A-Za-z0-9_ .\-]+\|[A-Za-z0-9_ .\-]+\|/

function looksCef(def: ParserDef): boolean {
  const blob = [...def.conditions, ...def.fields].join(' ')
  return blob.includes('CEF:') || CEF_PIPES.test(blob)
}

/**
 * Assemble a real CEF record instead of loose fragments. CEF has a fixed
 * 7-field header followed by key=value extensions. Definitions only ever pin
 * part of that header (usually via a condition like `|Vendor|Product|`), so the
 * pinned segment is reused verbatim where present and the rest is filled from
 * the definition's own Vendor/Product.
 */
function assembleCef(
  def: ParserDef, pats: string[], score: (s: string) => number, opts: SynthOptions, realism: number,
): Assembled {
  const { kvs, raws, skipped } = fragments(pats, score, false, opts)
  const injected: string[] = []
  let pinnedPipes: string | null = null
  for (const cond of def.conditions) {
    const m = CEF_PIPES.exec(cond ?? '')
    if (m) { pinnedPipes = m[0]; break }
  }
  const middle = pinnedPipes ?? `|${(def.vendor || 'Unknown').trim()}|${(def.product || 'Unknown').trim()}|`
  const sig = (def.dataType || 'event').trim() || 'event'
  const header = `CEF:0${middle}1.0|${sig}|${sig}|5|`

  const all = [...raws, ...kvs]
  const ext = all.filter((p) => !p.includes('CEF:') && !CEF_PIPES.test(p))
  const leftover = all.filter((p) => !ext.includes(p))

  const render = () => {
    const body = ext.join(' ').trim()
    const tail = leftover.join(' ').trim()
    const line = (header + body).trim()
    return tail ? `${line} ${tail}` : line
  }
  let line = render()
  for (const cond of def.conditions) {
    if (!cond || line.includes(cond)) continue
    injected.push(cond)
    leftover.push(cond)
    line = render()
  }
  return { line, injected, skipped, realism }
}

export function detectFormat(line: string): WireFormat {
  const text = (line ?? '').trim()
  if (!text) return 'empty'
  if (text.startsWith('{') || text.startsWith('[')) {
    try { JSON.parse(text); return 'json' } catch { /* fall through */ }
  }
  if (text.includes('CEF:') || CEF_PIPES.test(text)) return 'cef'
  if (text.includes('LEEF:')) return 'leef'
  if (/\{[\s\S]*\}/.test(text)) return 'json-embedded'
  if ((text.match(/[\w.\-]+=[^\s=]/g) ?? []).length >= 2) return 'kv'
  return 'raw'
}

export const EXTENSION: Record<WireFormat, string> = {
  json: '.json', cef: '.log', leef: '.log',
  'json-embedded': '.log', kv: '.log', raw: '.log', empty: '.log',
}

function evaluate(line: string, def: ParserDef, compiled: Compiled[]) {
  const missing = def.conditions.filter((c) => c && !line.includes(c))
  let nMatched = 0
  const captures: Record<string, string> = {}
  for (const { rx } of compiled) {
    const m = rx.exec(line)
    if (!m) continue
    nMatched++
    for (const [name, val] of Object.entries(m.groups ?? {})) {
      if (val === undefined) continue
      const clean = name.replace(/__\d+$/, '')
      if (!(clean in captures)) captures[clean] = val
    }
  }
  let jsonValid: boolean | null = null
  const jm = /\{[\s\S]*\}/.exec(line)
  if (jm) {
    try { JSON.parse(jm[0]); jsonValid = true } catch { jsonValid = false }
  }
  return { line, nMatched, missingConditions: missing, captures, jsonValid }
}

/**
 * Satisfying every condition outranks well-formed JSON, which outranks field
 * coverage. Malformed JSON is disqualifying for datagen output even if it would
 * match more field regexes. `realism` only breaks ties, so a cosmetic
 * preference can never cost coverage.
 */
function rankKey(ev: { missingConditions: string[]; jsonValid: boolean | null; nMatched: number },
  nFields: number, realism: number): [number, number, number, number] {
  return [
    ev.missingConditions.length === 0 ? 1 : 0,
    ev.jsonValid !== false ? 1 : 0,
    nFields ? ev.nMatched / nFields : 0,
    realism,
  ]
}

function better(a: [number, number, number, number], b: [number, number, number, number]): boolean {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] > b[i]
  }
  return false
}

const POLICIES: [BranchPolicy, boolean, number][] = [
  ['short', false, 3],
  ['content', false, 2],
  ['short', true, 1],
  ['content', true, 0],
]

/**
 * Re-verify an arbitrary line against a definition.
 *
 * Needed because scenario events are hand-editable: an edit can break a
 * condition and stop the parser matching the event altogether, and the only
 * honest way to present that is to re-check on every change rather than trust
 * the numbers from generation time.
 */
export function verifyLine(line: string, def: ParserDef): Evaluation {
  const patterns = def.fields.filter((p) => p.trim())
  const { safe, unevaluable } = compileFields(patterns)
  const ev = evaluate(sanitize(line), def, safe)
  const { pinned } = conditionMembers(def.conditions)
  return {
    line: ev.line,
    format: detectFormat(ev.line),
    nFields: safe.length,
    nMatched: ev.nMatched,
    missingConditions: ev.missingConditions,
    unevaluable,
    captures: ev.captures,
    jsonValid: ev.jsonValid,
    injectedConditions: [],
    pinned: Object.fromEntries(pinned.map((p) => [p.path[p.path.length - 1], p.value])),
  }
}

export function buildLine(def: ParserDef, variant = 0, entities?: EntityContext): Evaluation {
  const patterns = def.fields.filter((p) => p.trim())
  const { safe, unevaluable } = compileFields(patterns)
  const safePats = safe.map((s) => s.pattern)
  const score = (text: string) => safe.reduce((n, { rx }) => n + (rx.test(text) ? 1 : 0), 0)
  const jsonPats = safePats.filter((p) => hasJsonKeys(p))

  const strategies: Assembled[] = []
  for (const [branchPolicy, fillOptional, realism] of POLICIES) {
    const opts: SynthOptions = { variant, branchPolicy, fillOptional, entities }
    strategies.push(assembleFlat(def, safePats, score, opts, realism))
    if (jsonPats.length) {
      strategies.push(assembleTree(def, jsonPats, safePats, score, opts, realism))
    }
    if (looksCef(def)) {
      strategies.push(assembleCef(def, safePats, score, opts, realism + 4))
    }
  }

  let best: ReturnType<typeof evaluate> | null = null
  let bestMeta: Assembled | null = null
  for (const s of strategies) {
    const ev = evaluate(sanitize(s.line), def, safe)
    if (!best || better(rankKey(ev, safe.length, s.realism), rankKey(best, safe.length, bestMeta!.realism))) {
      best = ev
      bestMeta = s
    }
  }

  const { pinned } = conditionMembers(def.conditions)
  return {
    line: best!.line,
    format: detectFormat(best!.line),
    nFields: safe.length,
    nMatched: best!.nMatched,
    missingConditions: best!.missingConditions,
    unevaluable: [...unevaluable, ...bestMeta!.skipped],
    captures: best!.captures,
    jsonValid: best!.jsonValid,
    injectedConditions: bestMeta!.injected,
    pinned: Object.fromEntries(pinned.map((p) => [p.path[p.path.length - 1], p.value])),
  }
}

/**
 * Up to `n` distinct verified samples. Only lines that satisfy every condition
 * and are not malformed JSON are kept, so a sample set is never silently worse
 * than a single sample. If a definition cannot produce `n` distinct passing
 * lines, fewer are returned -- padding with duplicates would misrepresent the
 * variety available.
 */
export function buildSamples(def: ParserDef, n = 10): Evaluation[] {
  const seen = new Set<string>()
  const out: Evaluation[] = []
  let bestFailed: Evaluation | null = null
  for (let variant = 0; variant < n * 3 && out.length < n; variant++) {
    const res = buildLine(def, variant)
    if (!res.line || seen.has(res.line)) continue
    const passing = res.missingConditions.length === 0 && res.jsonValid !== false
    if (!passing) {
      if (!bestFailed || better(rankKey(res, res.nFields, 0), rankKey(bestFailed, bestFailed.nFields, 0))) {
        bestFailed = res
      }
      continue
    }
    seen.add(res.line)
    out.push(res)
  }
  if (!out.length && bestFailed) out.push(bestFailed)
  return out
}

export { FILL_TOKEN, keysIn }
