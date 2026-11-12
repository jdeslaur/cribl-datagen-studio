/**
 * Structure-aware assembly for JSON-format parser definitions.
 *
 * Concatenating fragments fails for parsers that reach *across* nested JSON:
 *   "userIdentity":\{("[^,]+,){0,10}"type"\\?:\s{0,100}\\?"({user_type}[^"]+?)
 *   "userIdentity".{1,2000}?"type":"(user|User|IAMUser)".{1,2000}?"userName"\\?:
 * That yields wildcard filler and unbalanced braces, so instead a *key path* is
 * derived per capture group and a real object tree is built.
 *
 * Path inference, from the pattern text alone so wildcards contribute nothing:
 *   - quoted literal followed by ':' then '{'  -> parent key
 *   - quoted literal followed by a '.' wildcard -> parent key (a structural
 *     landmark, as in "userIdentity".{1,2000}?"type")
 *   - quoted literal followed by ':' otherwise -> leaf key
 * A capture group's leaf is the nearest preceding leaf key; its ancestors are
 * the parent keys before it.
 */

const IDENT = String.raw`[A-Za-z_][A-Za-z0-9_.\- ]{0,60}?`
const BARE = String.raw`[A-Za-z_][A-Za-z0-9_]{2,60}`
// A quote, optionally preceded by the escaped-backslash form used for
// stringified JSON (the literal characters \ \ ?).
const Q = String.raw`(?:\\\\\?)?"`
const QUANT = String.raw`(?:\{\d+(?:,\d+)?\}\??)?`
const NOISE = String.raw`(?:\\s\{\d+(?:,\d+)?\}|\\\\\?|\{\d+(?:,\d+)?\}|\s|\?)*`
const WILD = String.raw`\.(?:\{\d+(?:,\d+)?\}\??|\+\??|\*\??)`

type Role = 'parent' | 'leaf'

// Ordered: the first rule to claim a position wins. A wildcard can swallow one
// of a key's quotes, so the last two rules recognise keys missing their opening
// or closing quote in the pattern text -- as in
//   "{1,20}responseElements.+?userName\\?":
// which names parent `responseElements` and leaf `userName`.
const KEY_RULES: [RegExp, Role][] = [
  [new RegExp(`${Q}${QUANT}(${IDENT})${Q}${QUANT}${NOISE}:${NOISE}\\\\?\\{`, 'g'), 'parent'],
  [new RegExp(`${Q}${QUANT}(${IDENT})${Q}${QUANT}${WILD}`, 'g'), 'parent'],
  [new RegExp(`${Q}${QUANT}(${IDENT})${Q}${QUANT}${NOISE}:`, 'g'), 'leaf'],
  [new RegExp(`"${QUANT}(${BARE})${WILD}`, 'g'), 'parent'],
  [new RegExp(`(${BARE})${Q}${QUANT}${NOISE}:`, 'g'), 'leaf'],
]

const LITERAL_VALUE = new RegExp(
  `${Q}${QUANT}(${IDENT})${Q}${QUANT}${NOISE}:${NOISE}${Q}${QUANT}` +
    String.raw`([A-Za-z0-9_.\-/ ]{1,80}?)` +
    Q,
  'g',
)

export interface KeyHit {
  pos: number
  key: string
  role: Role
}

export function keysIn(pattern: string): KeyHit[] {
  const claimed = new Map<number, KeyHit>()
  for (const [rule, role] of KEY_RULES) {
    rule.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = rule.exec(pattern)) !== null) {
      if (m[0].length === 0) { rule.lastIndex++; continue }
      const pos = m.index + m[0].indexOf(m[1])
      if (!claimed.has(pos)) claimed.set(pos, { pos, key: m[1].trim(), role })
    }
  }
  return [...claimed.values()].sort((a, b) => a.pos - b.pos)
}

export function hasJsonKeys(pattern: string): boolean {
  return keysIn(pattern).length > 0
}

/** Key path for a capture group starting at `groupStart`. */
export function pathFor(pattern: string, groupStart: number): string[] | null {
  const keys = keysIn(pattern)
  const before = keys.filter((k) => k.pos < groupStart)
  if (!before.length) return null
  let leaf: KeyHit | undefined
  for (let i = before.length - 1; i >= 0; i--) {
    if (before[i].role === 'leaf') { leaf = before[i]; break }
  }
  if (!leaf) {
    // Only landmark keys precede the group; treat the last as the leaf.
    return [before[before.length - 1].key]
  }
  const leafPos = leaf.pos
  const parents = before.filter((k) => k.role === 'parent' && k.pos < leafPos).map((k) => k.key)
  return [...parents, leaf.key]
}

/** Key paths whose value the pattern itself pins to a literal. */
export function literalMembers(pattern: string): [string[], string][] {
  const out: [string[], string][] = []
  const keys = keysIn(pattern)
  LITERAL_VALUE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = LITERAL_VALUE.exec(pattern)) !== null) {
    if (m[0].length === 0) { LITERAL_VALUE.lastIndex++; continue }
    const value = m[2].trim()
    if (!value || value.startsWith('\\')) continue
    const parents = keys.filter((k) => k.role === 'parent' && k.pos < m!.index).map((k) => k.key)
    out.push([[...parents, m[1].trim()], value])
  }
  return out
}

export type TreeNode = { [key: string]: unknown }

/**
 * Insert at path. First write wins unless `force`: earlier patterns (the base
 * template's) tend to be the more specific ones, and a later alternation branch
 * targeting the same key would otherwise overwrite a good value with a worse
 * one. Conditions pass force because they are authoritative. Dicts are never
 * clobbered by scalars.
 */
export function insert(tree: TreeNode, path: string[], value: unknown, force = false): void {
  let node = tree
  for (const key of path.slice(0, -1)) {
    let next = node[key]
    if (typeof next !== 'object' || next === null || Array.isArray(next)) {
      next = {}
      node[key] = next
    }
    node = next as TreeNode
  }
  const leaf = path[path.length - 1]
  const existing = node[leaf]
  const isObj = typeof existing === 'object' && existing !== null && !Array.isArray(existing)
  if (leaf in node && (isObj || !force)) return
  node[leaf] = value
}

/** Render a string value as the JSON type it looks like. */
export function coerce(value: string): unknown {
  if (value === 'true') return true
  if (value === 'false') return false
  if (value === 'null') return null
  if (/^-?\d{1,15}$/.test(value)) return Number(value)
  return value
}

/** Separator style is not recoverable from the config, so all are tried. */
export const SEPARATOR_STYLES: [string, string][] = [
  [',', ':'],   // compact; required by patterns like "userIdentity":\{
  [',', ': '],  // one space after colon; required by literal-space patterns
  [', ', ': '], // fully spaced
]

export function serialize(tree: TreeNode, [itemSep, keySep]: [string, string]): string {
  const render = (v: unknown): string => {
    if (v === null) return 'null'
    if (typeof v === 'boolean' || typeof v === 'number') return String(v)
    if (typeof v === 'string') return JSON.stringify(v)
    if (Array.isArray(v)) return `[${v.map(render).join(itemSep)}]`
    const entries = Object.entries(v as TreeNode)
    return `{${entries.map(([k, val]) => `${JSON.stringify(k)}${keySep}${render(val)}`).join(itemSep)}}`
  }
  return render(tree)
}

/**
 * Members derivable from Conditions. Conditions are the most informative part
 * of a definition: some pin an exact key/value pair, which is real recovered
 * data rather than a placeholder.
 */
export function conditionMembers(conditions: string[]): {
  pinned: { path: string[]; value: string; condition: string }[]
  keysOnly: { path: string[]; condition: string }[]
} {
  const pinned: { path: string[]; value: string; condition: string }[] = []
  const keysOnly: { path: string[]; condition: string }[] = []
  for (const cond of conditions) {
    const c = cond.trim()
    let m = /^"([A-Za-z_][A-Za-z0-9_.\-]*)"\s*:\s*"([^"]*)"$/.exec(c)
    if (m) { pinned.push({ path: [m[1]], value: m[2], condition: cond }); continue }
    m = /^"([A-Za-z_][A-Za-z0-9_.\-]*)"\s*:\s*([A-Za-z0-9_.\-]+)$/.exec(c)
    if (m) { pinned.push({ path: [m[1]], value: m[2], condition: cond }); continue }
    m = /^"([A-Za-z_][A-Za-z0-9_.\-]*)"\s*:\s*$/.exec(c)
    if (m) keysOnly.push({ path: [m[1]], condition: cond })
  }
  return { pinned, keysOnly }
}
