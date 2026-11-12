/**
 * Shared result view: generated events, verification numbers, the fields the
 * parser would extract, and what still needs a human.
 *
 * The provenance column is the point of this view. Everything the definition
 * pins is reproduced exactly; everything inside a capture group had to be
 * invented, because that is precisely the information a capture group discards.
 * Drawing that line explicitly is what makes the sample safe to hand over.
 */
import { useMemo } from 'react'
import type { Evaluation, ParserDef } from '../engine/types'
import { EXTENSION, PLACEHOLDER } from '../engine/generate'
import { FILL_TOKEN } from '../engine/synth'
import { isKnownField } from '../engine/fieldValues'

const FILL_RX = /<FILLME>|\[FILLME\]|_FILLME_|-FILLME-|\.FILLME\.|FILLME/g

function provenance(field: string, value: string, pinned: Record<string, string>, conditions: string[]) {
  if (pinned[field] === value) return { label: 'recovered from Conditions', cls: 'recovered' }
  // A bare quoted condition such as `"Spam"` pins a value without naming its
  // key, so the match has to be made on the value itself.
  if (conditions.some((c) => c && c.trim().replace(/^"|"$/g, '') === value)) {
    return { label: 'recovered from Conditions', cls: 'recovered' }
  }
  if (value.includes(FILL_TOKEN)) return { label: 'synthetic — replace', cls: 'replace' }
  if (value === PLACEHOLDER) return { label: 'placeholder — replace', cls: 'replace' }
  if (isKnownField(field)) return { label: 'generated (known field type)', cls: '' }
  return { label: 'generated (structural)', cls: '' }
}

function Events({ lines }: { lines: string[] }) {
  // Highlight filler so it reads as a placeholder, not as data.
  const html = useMemo(
    () =>
      lines
        .map((line, i) => {
          const esc = line
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
          // Escaping happens first, so the token forms must be matched in
          // their escaped shape (&lt;FILLME&gt; rather than <FILLME>).
          const marked = esc.replace(
            /&lt;FILLME&gt;|\[FILLME\]|_FILLME_|-FILLME-|\.FILLME\.|FILLME|"placeholder"/g,
            (m) => `<mark>${m}</mark>`,
          )
          return `<span class="ln">${String(i + 1).padStart(2, ' ')}</span>${marked}`
        })
        .join('\n'),
    [lines],
  )
  return <pre className="events" dangerouslySetInnerHTML={{ __html: html }} />
}

function download(name: string, text: string) {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}

export function buildNotes(def: ParserDef, samples: Evaluation[]): string {
  const first = samples[0]
  const cov = first.nFields ? Math.round((100 * first.nMatched) / first.nFields) : 0
  const fill = samples.reduce((n, s) => n + (s.line.match(FILL_RX)?.length ?? 0), 0)
  const ph = samples.reduce((n, s) => n + (s.line.split(`"${PLACEHOLDER}"`).length - 1), 0)
  const n = samples.length
  const L: string[] = []
  L.push(`# Sample data: \`${def.name}\``, '')
  L.push(`- **Vendor / Product**: ${def.vendor} / ${def.product}`)
  L.push(`- **Data type**: \`${def.dataType}\``)
  if (def.timeFormat) L.push(`- **Time format**: \`${def.timeFormat}\``)
  if (def.lms) L.push(`- **Collected via**: ${def.lms}`)
  L.push(`- **Detected wire format**: ${first.format}`)
  L.push(`- **Events generated**: ${n}`, '')
  L.push('## Verification', '')
  L.push(`- Conditions satisfied: **${def.conditions.length - first.missingConditions.length}/${def.conditions.length}**`)
  L.push(`- Field regexes matched: **${first.nMatched}/${first.nFields}** (${cov}%)`)
  if (first.jsonValid !== null) L.push(`- JSON well-formed: **${first.jsonValid ? 'yes' : 'no'}**`)
  L.push('', 'Every line was checked against this definition\'s own patterns, so the fields', 'below are what it will actually extract.', '')
  L.push('## Fields this parser extracts', '', '| Field | Example value | Where it came from |', '|---|---|---|')
  for (const k of Object.keys(first.captures).sort()) {
    const v = first.captures[k]
    const shown = (v.length <= 70 ? v : `${v.slice(0, 67)}...`).replace(/\|/g, '\\|')
    L.push(`| \`${k}\` | \`${shown}\` | ${provenance(k, v, first.pinned, def.conditions).label} |`)
  }
  L.push('', '## Needs a human', '')
  if (!fill && !ph) {
    L.push('Nothing flagged. Values are plausible but invented — swap in real hostnames,')
    L.push('users and IPs from the target environment if the samples need to look like')
    L.push('they came off your own wire.')
  } else {
    L.push('A capture group states that *something* occupies a position, never what it')
    L.push('was, so these cannot be recovered from the definition and are safe to')
    L.push('overwrite — the surrounding structure is what matters.', '')
    if (fill) {
      L.push(`- \`${FILL_TOKEN}\` — **${fill} total, ${Math.round(fill / n)} per event.** Positional`)
      L.push('  fields the parser skips over (often CEF/LEEF header slots, or text between')
      L.push('  two anchored keys). The token is wrapped in whatever delimiter the')
      L.push('  surrounding character class permits, so you can always see where it starts')
      L.push('  and ends. A find-and-replace across the file is usually enough.')
    }
    if (ph) {
      L.push(`- \`"${PLACEHOLDER}"\` — **${ph} total, ${Math.round(ph / n)} per event.** Keys named`)
      L.push('  only in `Conditions`: the parser proves the key exists but never reveals a')
      L.push('  value. The keys themselves are correct and must stay.')
    }
  }
  L.push('', '## Do not change', '')
  L.push('These substrings are `Conditions` — plain substring checks the parser requires.')
  L.push('Remove one and the parser stops matching the event entirely.', '')
  for (const c of def.conditions) if (c) L.push(`- \`${c}\``)
  L.push('', '## Feeding this into Cribl', '')
  L.push('The datagen file is raw events, one per line, in this source\'s native format —')
  L.push('no wrapper object. Point a Datagen source at it and each line is replayed as')
  L.push('one event.', '')
  return L.join('\n')
}

export default function SampleResult({ def, samples }: { def: ParserDef; samples: Evaluation[] }) {
  const first = samples[0]
  const lines = samples.map((s) => s.line)
  const cov = first.nFields ? Math.round((100 * first.nMatched) / first.nFields) : 0
  const condOk = def.conditions.length - first.missingConditions.length
  const fill = samples.reduce((n, s) => n + (s.line.match(FILL_RX)?.length ?? 0), 0)
  const ph = samples.reduce((n, s) => n + (s.line.split(`"${PLACEHOLDER}"`).length - 1), 0)
  const ext = EXTENSION[first.format]

  return (
    <>
      <div className="stats">
        <div className={`stat ${first.missingConditions.length ? 'bad' : 'ok'}`}>
          <div className="k">Conditions</div>
          <div className="v">{condOk}/{def.conditions.length}</div>
        </div>
        <div className={`stat ${cov === 100 ? 'ok' : cov >= 80 ? 'warn' : 'bad'}`}>
          <div className="k">Field regexes</div>
          <div className="v">{first.nMatched}/{first.nFields}</div>
        </div>
        {first.jsonValid !== null && (
          <div className={`stat ${first.jsonValid ? 'ok' : 'bad'}`}>
            <div className="k">JSON</div>
            <div className="v">{first.jsonValid ? 'valid' : 'broken'}</div>
          </div>
        )}
        <div className="stat">
          <div className="k">Events</div>
          <div className="v">{samples.length}</div>
        </div>
        <div className="stat">
          <div className="k">Format</div>
          <div className="v" style={{ fontSize: 13 }}>{first.format}</div>
        </div>
        {(fill > 0 || ph > 0) && (
          <div className="stat warn">
            <div className="k">To fix by hand</div>
            <div className="v" style={{ fontSize: 13 }}>{fill + ph} tokens</div>
          </div>
        )}
      </div>

      <div className="controls">
        <button className="btn primary" onClick={() => download(def.name + ext, lines.join('\n') + '\n')}>
          Download {def.name}{ext}
        </button>
        <button className="btn" onClick={() => download(`${def.name}.NOTES.md`, buildNotes(def, samples))}>
          Download NOTES.md
        </button>
        <button className="btn" onClick={() => void navigator.clipboard?.writeText(lines.join('\n'))}>
          Copy events
        </button>
      </div>

      {first.missingConditions.length > 0 && (
        <div className="note warn" style={{ marginBottom: 16 }}>
          <strong>{first.missingConditions.length} condition(s) unsatisfied.</strong> This
          definition requires substrings that could not be placed without breaking the
          format, so the parser will not match these events:{' '}
          <code>{first.missingConditions.join('  ')}</code>
        </div>
      )}

      <section className="block">
        <h3>Generated events — one per line, native format</h3>
        <Events lines={lines} />
      </section>

      <section className="block">
        <h3>Fields this parser extracts ({Object.keys(first.captures).length})</h3>
        <table className="fields">
          <thead>
            <tr><th>Field</th><th>Example value</th><th>Where it came from</th></tr>
          </thead>
          <tbody>
            {Object.keys(first.captures).sort().map((k) => {
              const v = first.captures[k]
              const p = provenance(k, v, first.pinned, def.conditions)
              return (
                <tr key={k}>
                  <td className="k">{k}</td>
                  <td className="v">{v.length <= 90 ? v : `${v.slice(0, 87)}...`}</td>
                  <td className={`src ${p.cls}`}>{p.label}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </section>

      {(fill > 0 || ph > 0) && (
        <section className="block">
          <h3>Needs a human</h3>
          <div className="note warn">
            A capture group states that <em>something</em> occupies a position, never what
            it was, so the highlighted tokens cannot be recovered from the definition and
            are safe to overwrite — the surrounding structure is what matters.
            {fill > 0 && (
              <div style={{ marginTop: 8 }}>
                <code>{FILL_TOKEN}</code> — {fill} total, {Math.round(fill / samples.length)} per
                event. Wrapped in whatever delimiter the surrounding character class allows,
                so its boundaries are always visible.
              </div>
            )}
            {ph > 0 && (
              <div style={{ marginTop: 8 }}>
                <code>"{PLACEHOLDER}"</code> — {ph} total, {Math.round(ph / samples.length)} per
                event. Keys named only in <code>Conditions</code>; the key is right, the value
                was never revealed.
              </div>
            )}
          </div>
        </section>
      )}

      <section className="block">
        <h3>Do not change — Conditions ({def.conditions.length})</h3>
        <ul className="plain">
          {def.conditions.filter(Boolean).map((c, i) => <li key={i}>{c}</li>)}
        </ul>
      </section>

      {first.unevaluable.length > 0 && (
        <section className="block">
          <h3>Patterns excluded from scoring ({first.unevaluable.length})</h3>
          <div className="note">
            These could not be evaluated at all, so they are left out of the coverage
            denominator rather than counted as misses.
          </div>
          <ul className="plain" style={{ marginTop: 8 }}>
            {first.unevaluable.slice(0, 8).map((u, i) => (
              <li key={i}>[{u.reason}] {u.pattern.slice(0, 120)}</li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}
