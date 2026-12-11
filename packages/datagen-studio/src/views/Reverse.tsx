/**
 * Part 3: paste a parser definition, get the log it was written for.
 *
 * Accepts a raw config block or a markdown document with the config fenced.
 * Everything runs locally, so an in-development or proprietary parser can be
 * pasted without leaving the browser.
 */
import { useState } from 'react'
import { Alert, Button, NumberField, Table, Text, TextArea, defineColumns } from '@capra/core'
import { buildSamples } from '@cribl-datagen/engine/generate'
import { parseDefinition, templateRefs } from '@cribl-datagen/engine/parseConfig'
import type { Evaluation, ParserDef } from '@cribl-datagen/engine/types'
import SampleResult from '../components/SampleResult'

const EXAMPLE = `{
Name = acme-dlp-email-alert
  DataType = "dlp-email-alert"
  Conditions = [ """"message_id":""", """"attack_type":""", """"Spam"""" ]
  Fields = [
    """"received_time":\\s{0,100}"({time}\\d\\d\\d\\d-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\dZ)"""",
    """"threat_id":\\s{0,100}"({alert_id}[^"]{1,2000})"""",
    """"from_address":\\s{0,100}"(|({sender}[^,]{1,2000}?))",""",
    """"attack_type": "({event_name}[^"]{1,2000})"""",
  ]
}`

interface MetaRow {
  [key: string]: unknown
  id: string
  key: string
  value: string
}

const metaColumns = defineColumns<MetaRow>([
  { id: 'key', label: 'Field' },
  { id: 'value', label: 'Value' },
])

export default function Reverse() {
  const [text, setText] = useState('')
  const [def, setDef] = useState<ParserDef | null>(null)
  const [samples, setSamples] = useState<Evaluation[] | null>(null)
  const [count, setCount] = useState(10)
  const [error, setError] = useState<string | null>(null)
  const [refs, setRefs] = useState<string[]>([])

  function run(source = text) {
    setError(null)
    setSamples(null)
    setDef(null)
    if (!source.trim()) {
      setError('Paste a parser definition first.')
      return
    }
    try {
      const parsed = parseDefinition(source)
      if (!parsed.fields.length && !parsed.conditions.length) {
        setError(
          'No Conditions or Fields found. Expecting a definition with `Conditions = [ … ]` ' +
            'and/or `Fields = [ … ]`, optionally inside a fenced code block.',
        )
        return
      }
      setRefs(templateRefs(source))
      setDef(parsed)
      setSamples(buildSamples(parsed, count))
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const metaRows: MetaRow[] = def
    ? [
        { id: 'name', key: 'name', value: def.name },
        ...(def.vendor ? [{ id: 'vendor', key: 'vendor', value: def.vendor }] : []),
        ...(def.product ? [{ id: 'product', key: 'product', value: def.product }] : []),
        ...(def.dataType ? [{ id: 'dataType', key: 'dataType', value: def.dataType }] : []),
        ...(def.timeFormat ? [{ id: 'timeFormat', key: 'timeFormat', value: def.timeFormat }] : []),
        { id: 'conditions', key: 'conditions', value: String(def.conditions.length) },
        { id: 'fields', key: 'field patterns', value: String(def.fields.length) },
      ]
    : []

  return (
    <div className="page-narrow">
      <Text as="h2" variant="heading" FORCE__className="text-block">Reverse-engineer a log</Text>
      <Text FORCE__className="text-block">
        Paste a parser definition and get a source log that satisfies it. Runs entirely in
        this browser — nothing is uploaded, so unreleased or proprietary parsers are fine.
      </Text>

      <section className="block">
        <Text as="h3" variant="heading" FORCE__className="text-block">Parser definition</Text>
        <TextArea
          label="Parser definition"
          labelTrailingSlot={undefined}
          value={text}
          onChange={setText}
          autoSize={{ minRows: 12, maxRows: 24 }}
        />
        <div className="toolbar">
          <Button variant="primary" onClick={() => run()}>Reverse-engineer</Button>
          <NumberField label="Events" value={count} min={1} max={50} onChange={(v) => setCount(v ?? 1)} />
          <Button variant="secondary" onClick={() => { setText(EXAMPLE); run(EXAMPLE) }}>
            Load an example
          </Button>
          {text && (
            <Button variant="secondary" onClick={() => { setText(''); setDef(null); setSamples(null); setError(null) }}>
              Clear
            </Button>
          )}
        </div>
        {error && <Alert appearance="danger" title="Could not reverse-engineer this definition">{error}</Alert>}
      </section>

      {refs.length > 0 && (
        <Alert appearance="warning" title={`Unresolved template reference${refs.length > 1 ? 's' : ''}`}>
          <code>{refs.join(', ')}</code>. The referenced base fields are not in what you
          pasted, so the generated log covers only the patterns present. Paste the template
          body too for a complete reconstruction.
        </Alert>
      )}

      {def && samples && (
        <>
          <section className="block">
            <Text as="h3" variant="heading" FORCE__className="text-block">Read from the definition</Text>
            <Table columns={metaColumns} visibleColumns={['key', 'value']} items={metaRows} density="compact" />
          </section>
          <SampleResult def={def} samples={samples} />
        </>
      )}
    </div>
  )
}
