/**
 * Attack scenarios: resolve a kill chain against the corpus, review it, edit
 * the events by hand, and export.
 *
 * Editing is the reason this view is not just a list. A hand-edited line can
 * stop satisfying its parser — delete a required substring and the parser will
 * never match the event again — so every edit is re-verified immediately
 * against that event's own definition rather than trusting the numbers from
 * generation time.
 */
import { useEffect, useMemo, useState } from 'react'
import { loadIndex, loadVendor } from '../corpus'
import { SCENARIOS } from '../scenarios'
import { verifyLine } from '../engine/generate'
import { defaultEntities, ROLE_FIELDS, type EntityRole, type EntityValues } from '../engine/entities'
import {
  orderedEvents,
  runScenario,
  vendorsFor,
  type MitreIndex,
  type Scenario,
  type ScenarioEvent,
  type ScenarioRun,
} from '../engine/scenario'
import type { Evaluation, ParserDef } from '../engine/types'
import FirePanel from '../components/FirePanel'
import Composer, { blankScenario, loadCustomScenarios, saveCustomScenarios } from '../components/Composer'

const FILL_RX = /&lt;FILLME&gt;|\[FILLME\]|_FILLME_|-FILLME-|\.FILLME\.|FILLME|"placeholder"/g
const ROLES = Object.keys(ROLE_FIELDS) as EntityRole[]

/** Consecutive events sharing a step object are one burst. */
function groupByStep(events: ScenarioEvent[]): { firstIndex: number; events: ScenarioEvent[] }[] {
  const out: { firstIndex: number; events: ScenarioEvent[] }[] = []
  events.forEach((e, i) => {
    const last = out[out.length - 1]
    if (last && last.events[0].step === e.step) last.events.push(e)
    else out.push({ firstIndex: i, events: [e] })
  })
  return out
}

function slug(name: string) {
  return name.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_|_$/g, '') || 'unknown'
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

/** One event: editable, re-verified on every keystroke. */
function EventCard({
  event,
  line,
  onChange,
  edited,
  entityValues,
}: {
  event: ScenarioEvent
  line: string
  onChange: (next: string) => void
  edited: boolean
  entityValues: EntityValues
}) {
  const [open, setOpen] = useState(false)
  const def = event.def
  // Re-verify the *current* text, not the generated text.
  const live: Evaluation | null = useMemo(
    () => (def ? verifyLine(line, def) : null),
    [line, def],
  )

  if (!def || !live) {
    return (
      <div className="step unresolved">
        <div className="step-head">
          <span className="tech">{event.step.technique}</span>
          <span className="label">{event.step.label}</span>
          <span className="cat">{event.category}</span>
        </div>
        <div className="err">{event.unresolved}</div>
      </div>
    )
  }

  // The entity report describes what generation did. Once a line is edited it
  // no longer describes the text on screen, so pins are re-checked against the
  // current value -- otherwise a line with every entity deleted would still
  // claim to have them pinned.
  const landed = event.entities?.landed ?? []
  const stillPinned = landed.filter((r) => {
    const v = entityValues[r]
    return v !== undefined && line.includes(v)
  })
  const lostPins = landed.filter((r) => !stillPinned.includes(r))

  const condTotal = def.conditions.filter(Boolean).length
  const condOk = condTotal - live.missingConditions.length
  const broken = live.missingConditions.length > 0
  const cov = live.nFields ? Math.round((100 * live.nMatched) / live.nFields) : 0
  const time = new Date(event.atMs).toISOString().replace('T', ' ').slice(0, 19)

  return (
    <div className={`step${broken ? ' broken' : ''}`}>
      <div className="step-head">
        <span className="t">{time}</span>
        <span className="tech">{event.step.technique}</span>
        <span className="label">{event.step.label}</span>
        <span className="cat">{event.category}</span>
        {edited && <span className="badge">edited</span>}
      </div>
      <div className="step-sub">
        {event.product} · <code>{def.name}</code>
        {event.stackDeviation && (
          <span className="deviation"> · off-stack: {event.stackDeviation}</span>
        )}
      </div>

      <textarea
        className={`event-edit${broken ? ' broken' : ''}`}
        spellCheck={false}
        value={line}
        rows={Math.min(6, Math.ceil(line.length / 110) + 1)}
        onChange={(e) => onChange(e.target.value)}
      />

      <div className="step-stats">
        <span className={broken ? 'bad' : 'ok'}>conditions {condOk}/{condTotal}</span>
        <span className={cov === 100 ? 'ok' : cov >= 60 ? 'warn' : 'bad'}>
          fields {live.nMatched}/{live.nFields} ({cov}%)
        </span>
        {live.jsonValid !== null && (
          <span className={live.jsonValid ? 'ok' : 'bad'}>
            json {live.jsonValid ? 'valid' : 'broken'}
          </span>
        )}
        {stillPinned.length > 0 && (
          <span className="ok">pinned {stillPinned.join(', ')}</span>
        )}
        {lostPins.length > 0 && (
          <span className="bad" title="These entities were pinned at generation time but are no longer present in the edited text">
            pin lost {lostPins.join(', ')}
          </span>
        )}
        {event.entities && event.entities.unapplied.length > 0 && (
          <span className="dim" title="No capture group in this parser belongs to these roles, so the pin was never consulted">
            not applicable {event.entities.unapplied.join(', ')}
          </span>
        )}
        <button className="link" onClick={() => setOpen(!open)}>
          {open ? 'hide' : 'show'} extracted fields
        </button>
      </div>

      {broken && (
        <div className="note warn">
          This edit removed {live.missingConditions.length} required substring
          {live.missingConditions.length > 1 ? 's' : ''} — the parser will no longer match
          this event: <code>{live.missingConditions.join('  ')}</code>
        </div>
      )}

      {open && (
        <table className="fields compact">
          <tbody>
            {Object.keys(live.captures).sort().map((k) => (
              <tr key={k}>
                <td className="k">{k}</td>
                <td className="v">{live.captures[k].slice(0, 110)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}


/**
 * A burst step rendered as one group rather than N cards.
 *
 * Swarm steps emit 20-odd events each, and 116 stacked editors is unusable.
 * The first few are shown so the shape is visible; the rest expand on demand.
 * Editing stays per-event, since the point of editing is to change one line.
 */
function StepGroup({
  events,
  firstIndex,
  lines,
  onChange,
  entityValues,
}: {
  events: ScenarioEvent[]
  firstIndex: number
  lines: string[]
  onChange: (index: number, next: string) => void
  entityValues: EntityValues
}) {
  const PREVIEW = 3
  const [expanded, setExpanded] = useState(false)
  const step = events[0].step
  const shown = expanded ? events : events.slice(0, PREVIEW)
  const times = events.map((e) => e.atMs).sort((a, b) => a - b)
  const spanSec = Math.round((times[times.length - 1] - times[0]) / 1000)
  const perMin = spanSec > 0 ? (events.length / (spanSec / 60)).toFixed(1) : '∞'
  const editedHere = events.filter((e, k) => lines[firstIndex + k] !== e.line).length

  return (
    <div className="burst">
      <div className="burst-head">
        <span className="n">{events.length}×</span>
        <span className="tech">{step.technique}</span>
        <span className="label">{step.label}</span>
        <span className="cat">{step.category}</span>
        <span className="rate">
          {spanSec}s · {perMin}/min
        </span>
        {editedHere > 0 && <span className="badge">{editedHere} edited</span>}
      </div>
      <div className="burst-sub">
        {events[0].product} · <code>{events[0].def?.name}</code>
        {step.vary?.length ? ` · varying ${step.vary.join(', ')}` : ''}
      </div>
      {shown.map((e, k) => (
        <EventCard
          key={firstIndex + k}
          event={e}
          line={lines[firstIndex + k] ?? ''}
          edited={lines[firstIndex + k] !== e.line}
          entityValues={entityValues}
          onChange={(next) => onChange(firstIndex + k, next)}
        />
      ))}
      {events.length > PREVIEW && (
        <button className="btn" onClick={() => setExpanded(!expanded)}>
          {expanded ? `Collapse to ${PREVIEW}` : `Show all ${events.length} events`}
        </button>
      )}
    </div>
  )
}

export default function ScenarioView() {
  const [mitre, setMitre] = useState<MitreIndex | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [scenario, setScenario] = useState<Scenario>(SCENARIOS[0])
  const [entities, setEntities] = useState<EntityValues>(defaultEntities())
  const [custom, setCustom] = useState<Scenario[]>(() => loadCustomScenarios())
  const [composing, setComposing] = useState(false)
  const [run, setRun] = useState<ScenarioRun | null>(null)
  const [lines, setLines] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const base = new URL('corpus/mitre.json', new URL(import.meta.env.BASE_URL, window.location.href)).href
    fetch(base)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`mitre.json: HTTP ${r.status}`))))
      .then(setMitre, (e: Error) => setError(e.message))
  }, [])

  async function generate(s: Scenario, ents: EntityValues) {
    if (!mitre) return
    setBusy(true)
    setError(null)
    try {
      const index = await loadIndex()
      const fileFor = new Map(index.vendors.map((v) => [v.vendor, v.file]))
      // Only the vendors the planned stack needs, not the whole corpus.
      const needed = vendorsFor(s, mitre).filter((v) => fileFor.has(v))
      const chunks = await Promise.all(needed.map((v) => loadVendor(fileFor.get(v)!)))
      const byName = new Map<string, ParserDef>()
      for (const defs of chunks) for (const d of defs) byName.set(d.name, d)

      const r = runScenario(s, mitre, (n) => byName.get(n), ents, Date.now())
      setRun(r)
      setLines(r.events.map((e) => e.line))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  function editLine(index: number, next: string) {
    setLines((prev) => {
      const copy = [...prev]
      copy[index] = next
      return copy
    })
  }

  const ordered = run ? orderedEvents(run) : []
  const editedCount = run ? run.events.filter((e, i) => lines[i] !== e.line).length : 0

  function exportMerged() {
    if (!run) return
    const rows = run.events
      .map((e, i) => ({ at: e.atMs, line: lines[i] }))
      .filter((r) => r.line)
      .sort((a, b) => a.at - b.at)
    download(`${run.scenario.id}.log`, rows.map((r) => r.line).join('\n') + '\n')
  }

  function exportPerSource() {
    if (!run) return
    const bySource = new Map<string, { at: number; line: string }[]>()
    run.events.forEach((e, i) => {
      if (!lines[i] || !e.def) return
      const key = slug(e.product)
      const arr = bySource.get(key)
      if (arr) arr.push({ at: e.atMs, line: lines[i] })
      else bySource.set(key, [{ at: e.atMs, line: lines[i] }])
    })
    for (const [source, rows] of bySource) {
      rows.sort((a, b) => a.at - b.at)
      download(`${run.scenario.id}--${source}.log`, rows.map((r) => r.line).join('\n') + '\n')
    }
  }

  if (error && !mitre) {
    return <div className="content"><div className="err">Failed to load technique mappings: {error}</div></div>
  }

  return (
    <div className="content" style={{ maxWidth: 1180 }}>
      <h2 className="title" style={{ fontFamily: 'var(--sans)' }}>Attack scenarios</h2>
      <div className="subtitle">
        A chain of MITRE techniques resolved against the corpus into real parsers, sharing
        one cast of entities and one timeline ending now. Review and edit before export —
        every change is re-checked against that event's own parser.
      </div>

      <section className="block">
        <h3>Scenario</h3>
        <div className="scenario-pick">
          {[...SCENARIOS, ...custom].map((s) => (
            <button
              key={s.id}
              className={`scenario-card${s.id === scenario.id ? ' sel' : ''}`}
              onClick={() => { setScenario(s); setRun(null) }}
            >
              <div className="nm">{s.name}</div>
              <div className="meta">{s.steps.length} steps · {s.steps.map((x) => x.category).filter((c, i, a) => a.indexOf(c) === i).join(', ')}</div>
            </button>
          ))}
        </div>
        {scenario.description && (
          <div className="note" style={{ marginTop: 12 }}>{scenario.description}</div>
        )}
        <div className="controls" style={{ marginTop: 12 }}>
          <button className="btn" onClick={() => setComposing(!composing)}>
            {composing ? 'Hide composer' : 'Edit steps'}
          </button>
          <button className="btn" onClick={() => {
            const b = blankScenario()
            setScenario(b); setRun(null); setComposing(true)
          }}>New scenario</button>
          {custom.some((c) => c.id === scenario.id) && (
            <button className="btn" onClick={() => {
              const next = custom.filter((c) => c.id !== scenario.id)
              setCustom(next); saveCustomScenarios(next)
              setScenario(SCENARIOS[0]); setRun(null)
            }}>Delete saved</button>
          )}
        </div>
      </section>

      {composing && mitre && (
        <Composer
          mitre={mitre}
          scenario={scenario}
          onChange={(next) => { setScenario(next); setRun(null) }}
          onSave={(next) => {
            // Editing a built-in and saving forks it rather than shadowing it.
            // The built-ins live in code and cannot be overwritten, and a
            // duplicate id would collide on React keys, run ids and filenames.
            const isBuiltIn = SCENARIOS.some((b) => b.id === next.id)
            const saved = isBuiltIn
              ? { ...next, id: `${next.id}-custom-${Date.now().toString(36)}` }
              : next
            // Replace by id so re-saving an already-custom scenario does not
            // accumulate copies.
            const list = [...custom.filter((c) => c.id !== saved.id), saved]
            setCustom(list)
            saveCustomScenarios(list)
            // Follow the fork, so further edits apply to the copy.
            if (isBuiltIn) setScenario(saved)
          }}
          onClose={() => setComposing(false)}
        />
      )}

      <section className="block">
        <h3>Entities — shared across every step</h3>
        <div className="entity-grid">
          {ROLES.map((role) => (
            <label key={role}>
              <span>{role}</span>
              <input
                value={entities[role] ?? ''}
                placeholder="(not pinned)"
                onChange={(e) => setEntities({ ...entities, [role]: e.target.value || undefined })}
              />
            </label>
          ))}
        </div>
        <div className="controls" style={{ marginTop: 12 }}>
          <button className="btn primary" disabled={busy || !mitre} onClick={() => void generate(scenario, entities)}>
            {busy ? 'Resolving…' : run ? 'Regenerate' : 'Generate scenario'}
          </button>
          <button className="btn" onClick={() => setEntities(defaultEntities(Math.floor(Math.random() * 4)))}>
            Shuffle entities
          </button>
        </div>
        {error && <div className="err" style={{ marginTop: 10 }}>{error}</div>}
      </section>

      {run && (
        <>
          <section className="block">
            <h3>Resolved stack — one product per category</h3>
            <table className="fields">
              <tbody>
                {Object.entries(run.stack).map(([cat, product]) => (
                  <tr key={cat}><td className="k">{cat}</td><td className="v">{product}</td></tr>
                ))}
              </tbody>
            </table>
            <div className="note" style={{ marginTop: 10 }}>
              Steps sharing a category resolve to the same product, so the stream reads as
              one estate rather than a parade of vendors. Chosen by how many of the
              scenario's steps a product can cover, then by how thoroughly the corpus
              models it.
            </div>
          </section>

          <FirePanel scenarioId={run.scenario.id} events={run.events} lines={lines} />

          <section className="block">
            <h3>
              Timeline — {ordered.length} event{ordered.length === 1 ? '' : 's'}
              {editedCount > 0 && ` · ${editedCount} edited`}
            </h3>
            <div className="controls" style={{ marginBottom: 14 }}>
              <button className="btn primary" onClick={exportMerged}>Download merged .log</button>
              <button className="btn" onClick={exportPerSource}>Download per source</button>
              <button className="btn" onClick={() => void navigator.clipboard?.writeText(
                run.events.map((_e, i) => lines[i]).filter(Boolean).join('\n'),
              )}>Copy events</button>
              {editedCount > 0 && (
                <button className="btn" onClick={() => setLines(run.events.map((e) => e.line))}>
                  Revert edits
                </button>
              )}
            </div>
            {groupByStep(run.events).map((g) =>
              g.events.length === 1 ? (
                <EventCard
                  key={g.firstIndex}
                  event={g.events[0]}
                  line={lines[g.firstIndex] ?? ''}
                  edited={lines[g.firstIndex] !== g.events[0].line}
                  entityValues={run.entities}
                  onChange={(next) => editLine(g.firstIndex, next)}
                />
              ) : (
                <StepGroup
                  key={g.firstIndex}
                  events={g.events}
                  firstIndex={g.firstIndex}
                  lines={lines}
                  entityValues={run.entities}
                  onChange={editLine}
                />
              ),
            )}
          </section>
        </>
      )}
    </div>
  )
}

export { FILL_RX }
