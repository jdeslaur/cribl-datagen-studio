/**
 * Corpus access. The search index loads up front (~840 KB); full definitions
 * load per vendor on demand (~6.8 MB total) and are cached for the session.
 */
import type { CorpusIndex, ParserDef } from '@cribl-datagen/engine/types'

// Relative so it resolves under whatever base path the pack is served from.
const ROOT = new URL('corpus/', new URL(import.meta.env.BASE_URL, window.location.href)).href

let indexPromise: Promise<CorpusIndex> | null = null
const vendorCache = new Map<string, Promise<ParserDef[]>>()

export function loadIndex(): Promise<CorpusIndex> {
  if (!indexPromise) {
    indexPromise = fetch(`${ROOT}index.json`).then((r) => {
      if (!r.ok) throw new Error(`corpus index: HTTP ${r.status}`)
      return r.json() as Promise<CorpusIndex>
    })
  }
  return indexPromise
}

export function loadVendor(file: string): Promise<ParserDef[]> {
  let p = vendorCache.get(file)
  if (!p) {
    p = fetch(`${ROOT}v/${file}`).then((r) => {
      if (!r.ok) throw new Error(`vendor chunk ${file}: HTTP ${r.status}`)
      return r.json() as Promise<ParserDef[]>
    })
    vendorCache.set(file, p)
  }
  return p
}

/** Resolve one definition by parser name, loading only the vendor it needs. */
export async function loadParser(vendorFile: string, name: string): Promise<ParserDef | null> {
  const defs = await loadVendor(vendorFile)
  return defs.find((d) => d.name === name) ?? null
}
