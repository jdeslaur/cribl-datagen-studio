/**
 * Part 3: paste a parser definition, get the log it was written for.
 *
 * Accepts a raw config block or a markdown document with the config fenced.
 * Everything runs locally, so an in-development or proprietary parser can be
 * pasted without leaving the browser.
 */
import { useState } from 'react'
import { buildSamples } from '../engine/generate'
import { parseDefinition, templateRefs } from '../engine/parseConfig'
import type { Evaluation, ParserDef } from '../engine/types'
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

  return (
    <div className="content" style={{ maxWidth: 1100 }}>
      <h2 className="title" style={{ fontFamily: 'var(--sans)' }}>Reverse-engineer a log</h2>
      <div className="subtitle">
        Paste a parser definition and get a source log that satisfies it. Runs entirely in
        this browser — nothing is uploaded, so unreleased or proprietary parsers are fine.
      </div>

      <section className="block">
        <h3>Parser definition</h3>
        <textarea
          className="paste"
          spellCheck={false}
          placeholder="Paste a parser definition, or the markdown block containing it…"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="controls" style={{ marginTop: 10 }}>
          <button className="btn primary" onClick={() => run()}>Reverse-engineer</button>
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
          <button className="btn" onClick={() => { setText(EXAMPLE); run(EXAMPLE) }}>
            Load an example
          </button>
          {text && (
            <button className="btn" onClick={() => { setText(''); setDef(null); setSamples(null); setError(null) }}>
              Clear
            </button>
          )}
        </div>
        {error && <div className="err" style={{ marginTop: 10 }}>{error}</div>}
      </section>

      {refs.length > 0 && (
        <div className="note warn" style={{ marginBottom: 18 }}>
          <strong>Unresolved template reference{refs.length > 1 ? 's' : ''}:</strong>{' '}
          <code>{refs.join(', ')}</code>. The referenced base fields are not in what you
          pasted, so the generated log covers only the patterns present. Paste the template
          body too for a complete reconstruction.
        </div>
      )}

      {def && samples && (
        <>
          <section className="block">
            <h3>Read from the definition</h3>
            <table className="fields">
              <tbody>
                <tr><td className="k">name</td><td className="v">{def.name}</td></tr>
                {def.vendor && <tr><td className="k">vendor</td><td className="v">{def.vendor}</td></tr>}
                {def.product && <tr><td className="k">product</td><td className="v">{def.product}</td></tr>}
                {def.dataType && <tr><td className="k">dataType</td><td className="v">{def.dataType}</td></tr>}
                {def.timeFormat && <tr><td className="k">timeFormat</td><td className="v">{def.timeFormat}</td></tr>}
                <tr><td className="k">conditions</td><td className="v">{def.conditions.length}</td></tr>
                <tr><td className="k">field patterns</td><td className="v">{def.fields.length}</td></tr>
              </tbody>
            </table>
          </section>
          <SampleResult def={def} samples={samples} />
        </>
      )}
    </div>
  )
}
