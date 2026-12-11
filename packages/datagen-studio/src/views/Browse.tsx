/** Browse the corpus: search a parser, generate samples, download the file. */
import { useEffect, useMemo, useState } from 'react'
import { Alert, Button, EmptyState, NumberField, Spinner, Text, TextField } from '@capra/core'
import { loadIndex, loadParser } from '@cribl-datagen/app-kit/corpus'
import { buildSamples } from '@cribl-datagen/engine/generate'
import type { CorpusIndex, CorpusIndexRow, Evaluation, ParserDef } from '@cribl-datagen/engine/types'
import SampleResult from '../components/SampleResult'

export default function Browse() {
  const [index, setIndex] = useState<CorpusIndex | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<CorpusIndexRow | null>(null)
  const [def, setDef] = useState<ParserDef | null>(null)
  const [samples, setSamples] = useState<Evaluation[] | null>(null)
  const [count, setCount] = useState(10)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    loadIndex().then(setIndex, (e: Error) => setError(e.message))
  }, [])

  const vendorFile = useMemo(() => {
    const m = new Map<string, string>()
    for (const v of index?.vendors ?? []) m.set(v.vendor, v.file)
    return m
  }, [index])

  const hits = useMemo(() => {
    if (!index) return []
    const q = query.trim().toLowerCase()
    const rows = q
      ? index.parsers.filter((p) =>
          `${p.name} ${p.vendor} ${p.product} ${p.dataType}`.toLowerCase().includes(q),
        )
      : index.parsers
    return rows.slice(0, 400)
  }, [index, query])

  async function pick(row: CorpusIndexRow) {
    setSelected(row)
    setSamples(null)
    setDef(null)
    setBusy(true)
    try {
      const file = vendorFile.get(row.vendor)
      if (!file) throw new Error(`no chunk for vendor ${row.vendor}`)
      const d = await loadParser(file, row.name)
      if (!d) throw new Error(`${row.name} not found in ${file}`)
      setDef(d)
      setSamples(buildSamples(d, count))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  function regenerate() {
    if (!def) return
    setBusy(true)
    // Yield so the button's disabled state paints before the synchronous run.
    setTimeout(() => {
      setSamples(buildSamples(def, count))
      setBusy(false)
    }, 0)
  }

  if (error) return <Alert appearance="danger" title="Failed to load">{error}</Alert>

  let grouped: { label: string; rows: CorpusIndexRow[] }[] = []
  if (hits.length) {
    const byVendor = new Map<string, CorpusIndexRow[]>()
    for (const r of hits) {
      const arr = byVendor.get(r.vendor)
      if (arr) arr.push(r)
      else byVendor.set(r.vendor, [r])
    }
    grouped = [...byVendor].map(([label, rows]) => ({ label, rows }))
  }

  return (
    <div className="split-layout">
      <aside className="sidebar">
        <div className="sidebar-search">
          <TextField
            label="Search corpus"
            labelTrailingSlot={undefined}
            value={query}
            onChange={setQuery}
            helperText={
              index
                ? `${index.parsers.length.toLocaleString()} parsers · ${index.vendors.length} vendors` +
                  (hits.length >= 400 ? ' · showing first 400' : '')
                : 'Loading corpus index…'
            }
          />
        </div>
        <div className="sidebar-list">
          {grouped.map((g) => (
            <div key={g.label}>
              <Text as="div" variant="metric" FORCE__className="sidebar-group">{g.label}</Text>
              {g.rows.map((r) => (
                <button
                  key={`${r.vendor}/${r.name}`}
                  type="button"
                  className="sidebar-row"
                  aria-selected={selected?.name === r.name && selected?.vendor === r.vendor}
                  onClick={() => void pick(r)}
                >
                  <Text as="div" variant="code" FORCE__className="sidebar-row-name">{r.name}</Text>
                  <Text as="div" FORCE__className="sidebar-row-meta">
                    {r.product} · {r.dataType || 'no data type'} · {r.nFields}f/{r.nConditions}c
                  </Text>
                </button>
              ))}
            </div>
          ))}
        </div>
      </aside>

      <div className="detail-pane">
        {!def && !busy && (
          <EmptyState
            title="Pick a parser to get started"
            description="Choose a parser on the left to reverse-engineer the log it was written for. Generation runs entirely in this browser — nothing is sent anywhere. Each generated event is checked back against the definition's own patterns, so the verification numbers are measured, not claimed."
          />
        )}
        {busy && <Spinner size="lg" aria-label="Generating" />}
        {def && samples && !busy && (
          <>
            <Text as="h2" variant="heading" FORCE__className="text-block">{def.name}</Text>
            <Text FORCE__className="detail-subtitle">
              {def.vendor} / {def.product} · data type <code>{def.dataType}</code>
              {def.lms ? ` · via ${def.lms}` : ''}
            </Text>
            <div className="toolbar">
              <NumberField label="Events" value={count} min={1} max={50} onChange={(v) => setCount(v ?? 1)} />
              <Button variant="secondary" disabled={busy} onClick={regenerate}>Regenerate</Button>
            </div>
            {samples.length < count && (
              <Alert appearance="info">
                Only {samples.length} distinct event{samples.length === 1 ? '' : 's'} available.
                This definition has no field whose value can vary between samples, so further
                variants render identically — padding with duplicates would misrepresent the
                variety available.
              </Alert>
            )}
            <SampleResult def={def} samples={samples} />
          </>
        )}
      </div>
    </div>
  )
}
