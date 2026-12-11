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
import { Alert, Button, Pill, Table, Text, defineColumns } from '@capra/core'
import type { Evaluation, ParserDef } from '@cribl-datagen/engine/types'
import { EXTENSION, PLACEHOLDER } from '@cribl-datagen/engine/generate'
import { FILL_TOKEN } from '@cribl-datagen/engine/synth'
import { isKnownField } from '@cribl-datagen/engine/fieldValues'

const FILL_RX = /<FILLME>|\[FILLME\]|_FILLME_|-FILLME-|\.FILLME\.|FILLME/g

function provenance(field: string, value: string, pinned: Record<string, string>, conditions: string[]) {
  if (pinned[field] === value) return { label: 'recovered from Conditions', appearance: 'success' as const }
  // A bare quoted condition such as `"Spam"` pins a value without naming its
  // key, so the match has to be made on the value itself.
  if (conditions.some((c) => c && c.trim().replace(/^"|"$/g, '') === value)) {
    return { label: 'recovered from Conditions', appearance: 'success' as const }
  }
  if (value.includes(FILL_TOKEN)) return { label: 'synthetic — replace', appearance: 'warning' as const }
  if (value === PLACEHOLDER) return { label: 'placeholder — replace', appearance: 'warning' as const }
  if (isKnownField(field)) return { label: 'generated (known field type)', appearance: 'default' as const }
  return { label: 'generated (structural)', appearance: 'default' as const }
}

function Events({ lines }: { lines: string[] }) {
  // Highlight filler so it reads as a placeholder, not as data. No Capra
  // component supports mark-highlighted, line-numbered log text, so this
  // stays a native <pre> — styled with tokens, not a Capra component.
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
  return <pre className="events-log" dangerouslySetInnerHTML={{ __html: html }} />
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

interface FieldRow {
  [key: string]: unknown
  id: string
  field: string
  value: string
  source: string
  appearance: 'success' | 'warning' | 'default'
}

const fieldColumns = defineColumns<FieldRow>([
  { id: 'field', label: 'Field' },
  { id: 'value', label: 'Example value' },
  {
    id: 'source',
    label: 'Where it came from',
    render(_value, row) {
      return <Pill appearance={row.appearance} variant={row.appearance === 'default' ? 'outline' : 'muted'}>{row.source}</Pill>
    },
  },
])

export default function SampleResult({ def, samples }: { def: ParserDef; samples: Evaluation[] }) {
  const first = samples[0]
  const lines = samples.map((s) => s.line)
  const cov = first.nFields ? Math.round((100 * first.nMatched) / first.nFields) : 0
  const condOk = def.conditions.length - first.missingConditions.length
  const fill = samples.reduce((n, s) => n + (s.line.match(FILL_RX)?.length ?? 0), 0)
  const ph = samples.reduce((n, s) => n + (s.line.split(`"${PLACEHOLDER}"`).length - 1), 0)
  const ext = EXTENSION[first.format]

  const fieldRows: FieldRow[] = Object.keys(first.captures)
    .sort()
    .map((k) => {
      const v = first.captures[k]
      const p = provenance(k, v, first.pinned, def.conditions)
      return {
        id: k,
        field: k,
        value: v.length <= 90 ? v : `${v.slice(0, 87)}...`,
        source: p.label,
        appearance: p.appearance,
      }
    })

  return (
    <>
      <div className="pill-row">
        <Pill appearance={first.missingConditions.length ? 'danger' : 'success'}>
          {`Conditions ${condOk}/${def.conditions.length}`}
        </Pill>
        <Pill appearance={cov === 100 ? 'success' : cov >= 80 ? 'warning' : 'danger'}>
          {`Fields ${first.nMatched}/${first.nFields}`}
        </Pill>
        {first.jsonValid !== null && (
          <Pill appearance={first.jsonValid ? 'success' : 'danger'}>{`JSON ${first.jsonValid ? 'valid' : 'broken'}`}</Pill>
        )}
        <Pill appearance="default">{`Events ${samples.length}`}</Pill>
        <Pill appearance="default" variant="outline">{first.format}</Pill>
        {(fill > 0 || ph > 0) && <Pill appearance="warning">{`To fix: ${fill + ph} tokens`}</Pill>}
      </div>

      <div className="btn-row">
        <Button variant="primary" onClick={() => download(def.name + ext, lines.join('\n') + '\n')}>
          {`Download ${def.name}${ext}`}
        </Button>
        <Button variant="secondary" onClick={() => download(`${def.name}.NOTES.md`, buildNotes(def, samples))}>
          Download NOTES.md
        </Button>
        <Button variant="secondary" onClick={() => void navigator.clipboard?.writeText(lines.join('\n'))}>
          Copy events
        </Button>
      </div>

      {first.missingConditions.length > 0 && (
        <Alert appearance="danger" title={`${first.missingConditions.length} condition(s) unsatisfied`}>
          This definition requires substrings that could not be placed without breaking the
          format, so the parser will not match these events: <code>{first.missingConditions.join('  ')}</code>
        </Alert>
      )}

      <section className="block">
        <Text as="h3" variant="heading" FORCE__className="text-block">Generated events — one per line, native format</Text>
        <Events lines={lines} />
      </section>

      <section className="block">
        <Text as="h3" variant="heading" FORCE__className="text-block">Fields this parser extracts ({fieldRows.length})</Text>
        <Table
          aria-label="Fields the parser extracts from the generated event"
          columns={fieldColumns}
          visibleColumns={['field', 'value', 'source']}
          items={fieldRows}
          density="compact"
        />
      </section>

      {(fill > 0 || ph > 0) && (
        <section className="block">
          <Text as="h3" variant="heading" FORCE__className="text-block">Needs a human</Text>
          <Alert appearance="warning">
            A capture group states that <em>something</em> occupies a position, never what
            it was, so the highlighted tokens cannot be recovered from the definition and
            are safe to overwrite — the surrounding structure is what matters.
            {fill > 0 && (
              <div className="stack-sm">
                <code>{FILL_TOKEN}</code> — {fill} total, {Math.round(fill / samples.length)} per
                event. Wrapped in whatever delimiter the surrounding character class allows,
                so its boundaries are always visible.
              </div>
            )}
            {ph > 0 && (
              <div className="stack-sm">
                <code>"{PLACEHOLDER}"</code> — {ph} total, {Math.round(ph / samples.length)} per
                event. Keys named only in <code>Conditions</code>; the key is right, the value
                was never revealed.
              </div>
            )}
          </Alert>
        </section>
      )}

      <section className="block">
        <Text as="h3" variant="heading" FORCE__className="text-block">Do not change — Conditions ({def.conditions.length})</Text>
        <ul className="plain-list">
          {def.conditions.filter(Boolean).map((c, i) => <li key={i}><Text as="code" variant="code">{c}</Text></li>)}
        </ul>
      </section>

      {first.unevaluable.length > 0 && (
        <section className="block">
          <Text as="h3" variant="heading" FORCE__className="text-block">Patterns excluded from scoring ({first.unevaluable.length})</Text>
          <Text>These could not be evaluated at all, so they are left out of the coverage denominator rather than counted as misses.</Text>
          <ul className="plain-list">
            {first.unevaluable.slice(0, 8).map((u, i) => (
              <li key={i}>[{u.reason}] {u.pattern.slice(0, 120)}</li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}
