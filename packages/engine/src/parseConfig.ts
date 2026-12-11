/**
 * Tolerant reader for pasted parser definitions.
 *
 * The published format is HOCON-ish and frequently malformed (unbalanced
 * braces, missing commas between array entries, stray tabs), so this scans
 * rather than parses.
 *
 * Quoting note: triple-quoted strings hold the regexes, and the regexes
 * themselves contain quotes, so runs of 4+ quote characters are common:
 *   """"abx_message_id":"""  ->  opening """ + body '"abx_message_id":' + closing """
 * A run of n>=3 quotes contributes n-3 quote characters to the string body.
 */
import type { ParserDef } from './types'

const SCALARS: [RegExp, keyof ParserDef][] = [
  [/^[ \t]*Name[ \t]*=[ \t]*(.*)$/m, 'name'],
  [/^[ \t]*Vendor[ \t]*=[ \t]*(.*)$/m, 'vendor'],
  [/^[ \t]*Product[ \t]*=[ \t]*(.*)$/m, 'product'],
  [/^[ \t]*Lms[ \t]*=[ \t]*(.*)$/m, 'lms'],
  [/^[ \t]*DataType[ \t]*=[ \t]*(.*)$/m, 'dataType'],
  [/^[ \t]*TimeFormat[ \t]*=[ \t]*(.*)$/m, 'timeFormat'],
]

function readString(text: string, i: number): [string, number] {
  const n = text.length
  let q = 0
  while (i + q < n && text[i + q] === '"') q++

  if (q >= 3) {
    const body: string[] = ['"'.repeat(q - 3)]
    i += q
    while (i < n) {
      if (text[i] === '"') {
        let run = 0
        while (i + run < n && text[i + run] === '"') run++
        if (run >= 3) {
          body.push('"'.repeat(run - 3))
          return [body.join(''), i + run]
        }
        body.push('"'.repeat(run))
        i += run
      } else {
        body.push(text[i])
        i++
      }
    }
    return [body.join(''), n]
  }
  if (q === 2) return ['', i + 2]

  i++
  const body: string[] = []
  while (i < n) {
    const c = text[i]
    if (c === '\\' && i + 1 < n) { body.push(text.slice(i, i + 2)); i += 2 }
    else if (c === '"') return [body.join(''), i + 1]
    else { body.push(c); i++ }
  }
  return [body.join(''), n]
}

function readArray(text: string, i: number): [string[], number] {
  i++ // past '['
  const items: string[] = []
  const n = text.length
  while (i < n) {
    const c = text[i]
    if (c === ']') return [items, i + 1]
    if (c === '"') {
      const [val, next] = readString(text, i)
      items.push(val)
      i = next
    } else i++
  }
  return [items, n]
}

function fenceBody(text: string): string {
  const m = /```[A-Za-z]*\n([\s\S]*?)(?:\n```|$)/.exec(text)
  return m ? m[1] : text
}

/**
 * Parse a pasted definition. Accepts the raw config, or a markdown document
 * with the config in a fenced block.
 */
export function parseDefinition(input: string): ParserDef {
  const body = fenceBody(input)
  const def: ParserDef = {
    name: '', vendor: '', product: '', dataType: '',
    lms: '', timeFormat: '', conditions: [], fields: [],
  }

  for (const [rx, key] of SCALARS) {
    const m = rx.exec(body)
    if (!m) continue
    const rest = m[1].trim()
    let val: string
    if (rest.startsWith('"')) [val] = readString(rest, 0)
    else val = rest.split('#')[0].trim()
    ;(def as unknown as Record<string, string>)[key] = val
  }

  const cm = /^[ \t]*Conditions[ \t]*=[ \t]*\[/m.exec(body)
  if (cm) {
    const [items] = readArray(body, cm.index + cm[0].length - 1)
    def.conditions = items
  }

  // Every Fields array. The published docs emit the definition's own Fields
  // first, then append the body of any referenced template, so unioning them
  // resolves template references locally. Safe to over-include: an extra
  // pattern that does not match simply extracts nothing.
  const fieldsRx = /^[ \t]*Fields[ \t]*=[ \t]*(?:\$\{[^}]*\})?[ \t]*\[/gm
  let fm: RegExpExecArray | null
  while ((fm = fieldsRx.exec(body)) !== null) {
    const [items] = readArray(body, fm.index + fm[0].length - 1)
    def.fields.push(...items)
  }

  if (!def.name) def.name = 'pasted-definition'
  return def
}

/** Unresolved template references, so the UI can warn that fields are missing. */
export function templateRefs(input: string): string[] {
  const body = fenceBody(input)
  const out = new Set<string>()
  const rx = /\$\{([A-Za-z0-9_]+\.[A-Za-z0-9_.\-]+\.Fields)\}/g
  let m: RegExpExecArray | null
  while ((m = rx.exec(body)) !== null) out.add(m[1])
  return [...out]
}
