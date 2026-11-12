/** Browse the corpus: search a parser, generate samples, download the file. */
import { useEffect, useMemo, useState } from 'react'
import { loadIndex, loadParser } from '../corpus'
import { buildSamples } from '../engine/generate'
import type { CorpusIndex, CorpusIndexRow, Evaluation, ParserDef } from '../engine/types'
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

  if (error) return <div className="content"><div className="err">Failed: {error}</div></div>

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
    <>
      <aside className="sidebar">
        <div className="search">
          <input
            type="search"
            placeholder="Search parsers, vendors, data types…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="hint">
            {index
              ? `${index.parsers.length.toLocaleString()} parsers · ${index.vendors.length} vendors` +
                (hits.length >= 400 ? ' · showing first 400' : '')
              : 'Loading corpus index…'}
          </div>
        </div>
        <div className="list">
          {grouped.map((g) => (
            <div key={g.label}>
              <div className="group">{g.label}</div>
              {g.rows.map((r) => (
                <button
                  key={`${r.vendor}/${r.name}`}
                  className="row"
                  aria-selected={selected?.name === r.name && selected?.vendor === r.vendor}
                  onClick={() => void pick(r)}
                >
                  <div className="nm">{r.name}</div>
                  <div className="meta">
                    {r.product} · {r.dataType || 'no data type'} · {r.nFields}f/{r.nConditions}c
                  </div>
                </button>
              ))}
            </div>
          ))}
        </div>
      </aside>

      <div className="content">
        {!def && !busy && (
          <div className="empty">
            <p>Pick a parser on the left to reverse-engineer the log it was written for.</p>
            <p>
              Generation runs entirely in this browser — nothing is sent anywhere. Each
              generated event is checked back against the definition's own patterns, so
              the verification numbers are measured, not claimed.
            </p>
          </div>
        )}
        {busy && <div className="spinner">Generating…</div>}
        {def && samples && !busy && (
          <>
            <h2 className="title">{def.name}</h2>
            <div className="subtitle">
              {def.vendor} / {def.product} · data type <code>{def.dataType}</code>
              {def.lms ? ` · via ${def.lms}` : ''}
            </div>
            <div className="controls">
              <label>
                events
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={count}
                  onChange={(e) => setCount(Math.max(1, Math.min(50, Number(e.target.value) || 1)))}
                />
              </label>
              <button className="btn" onClick={regenerate} disabled={busy}>Regenerate</button>
            </div>
            {samples.length < count && (
              <div className="note" style={{ marginBottom: 16 }}>
                Only {samples.length} distinct event{samples.length === 1 ? '' : 's'} available.
                This definition has no field whose value can vary between samples, so further
                variants render identically — padding with duplicates would misrepresent the
                variety available.
              </div>
            )}
            <SampleResult def={def} samples={samples} />
          </>
        )}
      </div>
    </>
  )
}
