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
import { Alert, Button, Collapse, Pill, Spinner, Table, Text, TextArea, TextField, defineColumns } from '@capra/core'
import { loadIndex, loadVendor } from '@cribl-datagen/app-kit/corpus'
import { SCENARIOS } from '@cribl-datagen/engine/scenarios'
import { verifyLine } from '@cribl-datagen/engine/generate'
import { defaultEntities, ROLE_FIELDS, type EntityRole, type EntityValues } from '@cribl-datagen/engine/entities'
import {
  orderedEvents,
  runScenario,
  vendorsFor,
  type MitreIndex,
  type Scenario,
  type ScenarioEvent,
  type ScenarioRun,
} from '@cribl-datagen/engine/scenario'
import type { Evaluation, ParserDef } from '@cribl-datagen/engine/types'
import FirePanel from '../components/FirePanel'
import Composer, { blankScenario, loadCustomScenarios, saveCustomScenarios } from '../components/Composer'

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

interface CaptureRow {
  [key: string]: unknown
  id: string
  field: string
  value: string
}
const captureColumns = defineColumns<CaptureRow>([
  { id: 'field', label: 'Field' },
  { id: 'value', label: 'Value' },
])

interface StackRow {
  [key: string]: unknown
  id: string
  category: string
  product: string
}
const stackColumns = defineColumns<StackRow>([
  { id: 'category', label: 'Category' },
  { id: 'product', label: 'Product' },
])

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
      <div className="step-card unresolved">
        <div className="step-head">
          <Text as="span" variant="code">{event.step.technique}</Text>
          <Text as="span">{event.step.label}</Text>
          <Pill appearance="default" variant="outline">{event.category}</Pill>
        </div>
        <Alert appearance="danger">{event.unresolved}</Alert>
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
  const captureRows: CaptureRow[] = Object.keys(live.captures)
    .sort()
    .map((k) => ({ id: k, field: k, value: live.captures[k].slice(0, 110) }))

  return (
    <div className={`step-card${broken ? ' broken' : ''}`}>
      <div className="step-head">
        <Text as="span" variant="code">{time}</Text>
        <Text as="span" variant="code">{event.step.technique}</Text>
        <Text as="span">{event.step.label}</Text>
        <Pill appearance="default" variant="outline">{event.category}</Pill>
        {edited && <Pill appearance="warning" variant="muted">edited</Pill>}
      </div>
      <Text FORCE__className="step-sub">
        {event.product} · <code>{def.name}</code>
        {event.stackDeviation && <> · off-stack: {event.stackDeviation}</>}
      </Text>

      <TextArea
        label={`Event text for ${def.name}`}
        labelTrailingSlot={undefined}
        value={line}
        onChange={onChange}
        autoSize={{ minRows: 2, maxRows: 8 }}
      />

      <div className="step-stats">
        <Pill appearance={broken ? 'danger' : 'success'} variant="muted">{`conditions ${condOk}/${condTotal}`}</Pill>
        <Pill appearance={cov === 100 ? 'success' : cov >= 60 ? 'warning' : 'danger'} variant="muted">
          {`fields ${live.nMatched}/${live.nFields} (${cov}%)`}
        </Pill>
        {live.jsonValid !== null && (
          <Pill appearance={live.jsonValid ? 'success' : 'danger'} variant="muted">
            {`json ${live.jsonValid ? 'valid' : 'broken'}`}
          </Pill>
        )}
        {stillPinned.length > 0 && <Pill appearance="success" variant="outline">{`pinned ${stillPinned.join(', ')}`}</Pill>}
        {lostPins.length > 0 && (
          <Pill appearance="danger" variant="outline">{`pin lost ${lostPins.join(', ')}`}</Pill>
        )}
        {event.entities && event.entities.unapplied.length > 0 && (
          <Pill appearance="default" variant="outline">{`not applicable ${event.entities.unapplied.join(', ')}`}</Pill>
        )}
        <Button variant="secondary" size="sm" onClick={() => setOpen(!open)}>
          {`${open ? 'hide' : 'show'} extracted fields`}
        </Button>
      </div>

      {broken && (
        <Alert appearance="danger">
          This edit removed {live.missingConditions.length} required substring
          {live.missingConditions.length > 1 ? 's' : ''} — the parser will no longer match
          this event: <code>{live.missingConditions.join('  ')}</code>
        </Alert>
      )}

      {open && <Table columns={captureColumns} visibleColumns={['field', 'value']} items={captureRows} density="tight" />}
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

  const title = `${events.length}× ${step.technique} — ${step.label} (${step.category}, ${spanSec}s, ${perMin}/min)`

  return (
    <Collapse
      title={title}
      headingLevel={4}
      defaultExpanded
      headerTrailingContentSlot={editedHere > 0 ? <Pill appearance="warning" variant="muted">{`${editedHere} edited`}</Pill> : undefined}
    >
      <Text FORCE__className="step-sub">
        {events[0].product} · <code>{events[0].def?.name}</code>
        {step.vary?.length ? ` · varying ${step.vary.join(', ')}` : ''}
      </Text>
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
        <Button variant="secondary" onClick={() => setExpanded(!expanded)}>
          {expanded ? `Collapse to ${PREVIEW}` : `Show all ${events.length} events`}
        </Button>
      )}
    </Collapse>
  )
}

export default function ScenarioView() {
  const [mitre, setMitre] = useState<MitreIndex | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [scenario, setScenario] = useState<Scenario>(SCENARIOS[0])
  const [entities, setEntities] = useState<EntityValues>(defaultEntities())
  const [custom, setCustom] = useState<Scenario[]>([])
  const [composing, setComposing] = useState(false)
  const [run, setRun] = useState<ScenarioRun | null>(null)
  const [lines, setLines] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const base = new URL('corpus/mitre.json', new URL(import.meta.env.BASE_URL, window.location.href)).href
    fetch(base)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`mitre.json: HTTP ${r.status}`))))
      .then(setMitre, (e: Error) => setError(e.message))
    loadCustomScenarios().then(setCustom, () => undefined)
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

  const stackRows: StackRow[] = run
    ? Object.entries(run.stack).map(([category, product]) => ({ id: category, category, product }))
    : []

  if (error && !mitre) {
    return <Alert appearance="danger" title="Failed to load technique mappings">{error}</Alert>
  }

  return (
    <div className="page-wide">
      <Text as="h2" variant="heading" FORCE__className="text-block">Attack scenarios</Text>
      <Text FORCE__className="text-block">
        A chain of MITRE techniques resolved against the corpus into real parsers, sharing
        one cast of entities and one timeline ending now. Review and edit before export —
        every change is re-checked against that event's own parser.
      </Text>

      <section className="block">
        <Text as="h3" variant="heading" FORCE__className="text-block">Scenario</Text>
        <div className="scenario-grid">
          {[...SCENARIOS, ...custom].map((s) => (
            <button
              key={s.id}
              type="button"
              className={`scenario-card${s.id === scenario.id ? ' sel' : ''}`}
              onClick={() => { setScenario(s); setRun(null) }}
            >
              <Text as="div" variant="body">{s.name}</Text>
              <Text as="div" FORCE__className="scenario-card-meta">
                {s.steps.length} steps · {s.steps.map((x) => x.category).filter((c, i, a) => a.indexOf(c) === i).join(', ')}
              </Text>
            </button>
          ))}
        </div>
        {scenario.description && <Alert appearance="info">{scenario.description}</Alert>}
        <div className="toolbar">
          <Button variant="secondary" onClick={() => setComposing(!composing)}>
            {composing ? 'Hide composer' : 'Edit steps'}
          </Button>
          <Button variant="secondary" onClick={() => {
            const b = blankScenario()
            setScenario(b); setRun(null); setComposing(true)
          }}>New scenario</Button>
          {custom.some((c) => c.id === scenario.id) && (
            <Button variant="secondary" onClick={() => {
              const next = custom.filter((c) => c.id !== scenario.id)
              setCustom(next); void saveCustomScenarios(next)
              setScenario(SCENARIOS[0]); setRun(null)
            }}>Delete saved</Button>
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
            void saveCustomScenarios(list)
            // Follow the fork, so further edits apply to the copy.
            if (isBuiltIn) setScenario(saved)
          }}
          onClose={() => setComposing(false)}
        />
      )}

      <section className="block">
        <Text as="h3" variant="heading" FORCE__className="text-block">Entities — shared across every step</Text>
        <div className="entity-grid">
          {ROLES.map((role) => (
            <TextField
              key={role}
              label={role}
              labelTrailingSlot={undefined}
              value={entities[role] ?? ''}
              onChange={(v) => setEntities({ ...entities, [role]: v || undefined })}
            />
          ))}
        </div>
        <div className="toolbar">
          <Button variant="primary" disabled={busy || !mitre} onClick={() => void generate(scenario, entities)}>
            {busy ? 'Resolving…' : run ? 'Regenerate' : 'Generate scenario'}
          </Button>
          <Button variant="secondary" onClick={() => setEntities(defaultEntities(Math.floor(Math.random() * 4)))}>
            Shuffle entities
          </Button>
        </div>
        {error && <Alert appearance="danger">{error}</Alert>}
      </section>

      {run && (
        <>
          <section className="block">
            <Text as="h3" variant="heading" FORCE__className="text-block">Resolved stack — one product per category</Text>
            <Table columns={stackColumns} visibleColumns={['category', 'product']} items={stackRows} density="compact" />
            <Text FORCE__className="text-block">
              Steps sharing a category resolve to the same product, so the stream reads as
              one estate rather than a parade of vendors. Chosen by how many of the
              scenario's steps a product can cover, then by how thoroughly the corpus
              models it.
            </Text>
          </section>

          <FirePanel scenarioId={run.scenario.id} events={run.events} lines={lines} />

          <section className="block">
            <Text as="h3" variant="heading" FORCE__className="text-block">
              Timeline — {ordered.length} event{ordered.length === 1 ? '' : 's'}
              {editedCount > 0 && ` · ${editedCount} edited`}
            </Text>
            <div className="toolbar">
              <Button variant="primary" onClick={exportMerged}>Download merged .log</Button>
              <Button variant="secondary" onClick={exportPerSource}>Download per source</Button>
              <Button variant="secondary" onClick={() => void navigator.clipboard?.writeText(
                run.events.map((_e, i) => lines[i]).filter(Boolean).join('\n'),
              )}>Copy events</Button>
              {editedCount > 0 && (
                <Button variant="secondary" onClick={() => setLines(run.events.map((e) => e.line))}>
                  Revert edits
                </Button>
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
      {busy && !run && <Spinner size="lg" aria-label="Resolving scenario" />}
    </div>
  )
}
