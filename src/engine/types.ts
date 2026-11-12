/** A parser definition: the constraints a source log must satisfy. */
export interface ParserDef {
  name: string
  vendor: string
  product: string
  dataType: string
  lms?: string
  timeFormat?: string
  /** Mandatory substring checks. A line is only valid if every one is present. */
  conditions: string[]
  /** Opportunistic extraction patterns. One that does not match extracts nothing. */
  fields: string[]
}

export interface CorpusIndexRow {
  name: string
  vendor: string
  product: string
  dataType: string
  nFields: number
  nConditions: number
}

export interface CorpusVendor {
  vendor: string
  file: string
  nParsers: number
  products: string[]
}

export interface CorpusIndex {
  vendors: CorpusVendor[]
  parsers: CorpusIndexRow[]
}

export type WireFormat =
  | 'json'
  | 'json-embedded'
  | 'cef'
  | 'leef'
  | 'kv'
  | 'raw'
  | 'empty'

export interface Evaluation {
  line: string
  format: WireFormat
  nFields: number
  nMatched: number
  missingConditions: string[]
  unevaluable: { pattern: string; reason: string }[]
  captures: Record<string, string>
  /** null when the line contains no JSON object at all. */
  jsonValid: boolean | null
  /** Conditions that had to be injected as placeholders, not recovered. */
  injectedConditions: string[]
  pinned: Record<string, string>
}
