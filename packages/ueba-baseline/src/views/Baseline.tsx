/**
 * Configure and preview a behavioural baseline, then take it away as a Cribl
 * Datagen sample file.
 *
 * What this view deliberately does NOT do is produce a full-size artifact.
 * Planning the baseline is cheap — it is timing arithmetic over the roster, so
 * the statistics below are computed across the whole window, every event of it.
 * *Rendering* each event into a real vendor log line is not cheap: `buildLine`
 * runs four generation policies per event and takes roughly 2 ms, so a 14-day
 * baseline at 40 events/day is ~17,500 events and well over half a minute of
 * blocking work. That is not a workload to hand a sandboxed iframe.
 *
 * So the split is: this app plans the whole window and tells you honestly what
 * is in it, renders a bounded sample you can inspect and hand to a Datagen
 * source, and points at `npm run baseline` for the full artifact. The numbers
 * in the statistics panel describe the plan, not the sample, and are labelled
 * as such.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert,
  Button,
  Card,
  NumberField,
  Progress,
  Table,
  Tag,
  Text,
  TextField,
  defineColumns,
} from '@capra/core'
import { loadIndex, loadParser } from '@cribl-datagen/app-kit/corpus'
import {
  baselineEntities,
  baselineSummary,
  planBaseline,
  type BaselineEvent,
  type BaselineSummary,
} from '@cribl-datagen/engine/baseline'
import { createContext, entityReport } from '@cribl-datagen/engine/entities'
import { EXTENSION, buildLine } from '@cribl-datagen/engine/generate'
import { ROSTER } from '@cribl-datagen/engine/roster'
import type { CorpusIndex, CorpusIndexRow, ParserDef } from '@cribl-datagen/engine/types'

const DAY_MS = 86_400_000

/** Hard ceiling on rendered lines, independent of what the field allows. */
const RENDER_MAX = 4000

interface RenderedLine {
  line: string
  rare: boolean
}

interface Rendered {
  lines: RenderedLine[]
  format: string
  /** Share of rendered lines satisfying every one of the parser's conditions. */
  conditionsOk: number
  /** Mean share of the parser's field regexes that matched. */
  coverage: number
  /** Per-role identity-pinning outcome, as a share of rendered lines. */
  pinning: { role: string; landed: number; rejected: number; unapplied: number }[]
  /** True when the plan was larger than the render cap. */
  thinned: boolean
}

const pinColumns = defineColumns<{
  [key: string]: unknown
  id: string
  role: string
  landed: string
  rejected: string
  unapplied: string
}>([
  { id: 'role', label: 'Entity role' },
  { id: 'landed', label: 'Landed' },
  { id: 'rejected', label: 'Rejected by field regex' },
  { id: 'unapplied', label: 'Never captured by this parser' },
])

const userColumns = defineColumns<{
  [key: string]: unknown
  id: string
  user: string
  events: string
  topHost: string
  share: string
}>([
  { id: 'user', label: 'User' },
  { id: 'events', label: 'Events' },
  { id: 'topHost', label: 'Dominant host' },
  { id: 'share', label: 'Share on it' },
])

const pct = (n: number) => `${(n * 100).toFixed(1)}%`

function download(name: string, text: string) {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}

/**
 * Reduce a plan to at most `cap` events by dropping whole sessions.
 *
 * Thinning by event would be wrong. A session is the unit of coherence in this
 * model — one burst of activity from one host at one address, with log-normal
 * gaps inside it — and that clustering is the single property separating a
 * human baseline from metronome output. Keeping every k-th *session* instead
 * preserves each surviving burst intact while still spreading the sample
 * across the whole window, so the diurnal and weekly shape survives too.
 */
function thinBySession(events: BaselineEvent[], cap: number): BaselineEvent[] {
  if (events.length <= cap) return events
  const order = new Map<string, number>()
  for (const e of events) if (!order.has(e.sessionId)) order.set(e.sessionId, order.size)
  const keepEvery = Math.max(2, Math.ceil(events.length / cap))
  const out = events.filter((e) => (order.get(e.sessionId) ?? 0) % keepEvery === 0)
  // Guard against a pathological session-size distribution still overshooting.
  return out.length > cap ? out.slice(0, cap) : out
}

export default function Baseline() {
  // --- corpus / parser selection -------------------------------------------
  const [index, setIndex] = useState<CorpusIndex | null>(null)
  const [indexError, setIndexError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<CorpusIndexRow | null>(null)
  const [def, setDef] = useState<ParserDef | null>(null)

  // --- baseline shape ------------------------------------------------------
  const [seed, setSeed] = useState('baseline')
  const [days, setDays] = useState(14)
  const [eventsPerDay, setEventsPerDay] = useState(40)
  const [rarityPct, setRarityPct] = useState(2)
  const [renderCap, setRenderCap] = useState(500)

  // --- results -------------------------------------------------------------
  const [summary, setSummary] = useState<BaselineSummary | null>(null)
  const [rendered, setRendered] = useState<Rendered | null>(null)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState<string | null>(null)

  // Bumped on every generate; a stale async render checks it and bails rather
  // than writing results for a configuration the user has already changed.
  const runId = useRef(0)

  useEffect(() => {
    loadIndex().then(setIndex, (e: Error) => setIndexError(e.message))
  }, [])

  const vendorFile = useMemo(() => {
    const m = new Map<string, string>()
    for (const v of index?.vendors ?? []) m.set(v.vendor, v.file)
    return m
  }, [index])

  const hits = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!index || q.length < 2) return []
    return index.parsers
      .filter((p) =>
        [p.name, p.vendor, p.product, p.dataType].some((s) => s?.toLowerCase().includes(q)),
      )
      .slice(0, 60)
  }, [index, query])

  async function pick(row: CorpusIndexRow) {
    setSelected(row)
    setDef(null)
    setRendered(null)
    setError(null)
    const file = vendorFile.get(row.vendor)
    if (!file) {
      setError(`No vendor chunk for ${row.vendor}.`)
      return
    }
    try {
      const d = await loadParser(file, row.name)
      if (!d) throw new Error(`${row.name} not found in ${file}`)
      setDef(d)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  async function generate() {
    if (!def) {
      setError('Pick a parser to render the baseline as.')
      return
    }
    const id = ++runId.current
    setBusy(true)
    setProgress(0)
    setError(null)
    setRendered(null)

    const toMs = Date.now()
    const fromMs = toMs - days * DAY_MS

    try {
      // Cheap: pure arithmetic over the roster, so the statistics describe the
      // whole window rather than the rendered sample.
      const plan = planBaseline({
        seed,
        fromMs,
        toMs,
        eventsPerDay,
        rarity: rarityPct / 100,
      })
      setSummary(baselineSummary(plan))

      const cap = Math.min(renderCap, RENDER_MAX)
      const sample = thinBySession(plan, cap)

      const lines: RenderedLine[] = []
      const landed = new Map<string, number>()
      const rejected = new Map<string, number>()
      const unapplied = new Map<string, number>()
      const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1)
      let condOk = 0
      let coverage = 0
      let format = 'raw'

      for (let i = 0; i < sample.length; i++) {
        const ev = sample[i]
        const ctx = createContext(baselineEntities(ev), { atMs: ev.atMs })
        const res = buildLine(def, i, ctx)
        lines.push({ line: res.line, rare: Boolean(ev.rare) })
        if (i === 0) format = res.format
        if (!res.missingConditions.length) condOk++
        if (res.nFields) coverage += res.nMatched / res.nFields

        const rep = entityReport(ctx)
        for (const r of rep.landed) bump(landed, r)
        for (const r of rep.rejected) bump(rejected, r)
        for (const r of rep.unapplied) bump(unapplied, r)

        // Yield to the event loop periodically so the progress bar actually
        // paints and the tab stays responsive. Without this the whole render
        // is one blocking task and the UI freezes with no feedback.
        if (i % 100 === 99) {
          setProgress((i + 1) / sample.length)
          await new Promise((r) => setTimeout(r, 0))
          if (runId.current !== id) return
        }
      }

      const n = Math.max(1, sample.length)
      const roles = [...new Set([...landed.keys(), ...rejected.keys(), ...unapplied.keys()])].sort()
      setRendered({
        lines,
        format,
        conditionsOk: condOk / n,
        coverage: coverage / n,
        thinned: sample.length < plan.length,
        pinning: roles.map((role) => ({
          role,
          landed: (landed.get(role) ?? 0) / n,
          rejected: (rejected.get(role) ?? 0) / n,
          unapplied: (unapplied.get(role) ?? 0) / n,
        })),
      })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      if (runId.current === id) {
        setBusy(false)
        setProgress(1)
      }
    }
  }

  function reset() {
    runId.current++
    setSeed('baseline')
    setDays(14)
    setEventsPerDay(40)
    setRarityPct(2)
    setRenderCap(500)
    setSummary(null)
    setRendered(null)
    setError(null)
    setBusy(false)
  }

  const ext = rendered ? (EXTENSION[rendered.format as keyof typeof EXTENSION] ?? '.log') : '.log'
  const fileName = def ? `${def.name}.baseline${ext}` : 'baseline.log'

  const cliCommand =
    `npm run baseline -- --parser ${def?.name ?? '<parser>'}` +
    ` --days ${days} --seed ${seed} --events-per-day ${eventsPerDay}` +
    ` --rarity ${(rarityPct / 100).toFixed(3)}`

  return (
    <div className="config-grid">
      <div className="col-full">
        <Alert appearance="info" title="What this produces, and what it does not">
          A learnable behavioural baseline for {ROSTER.length} credentials, rendered as real log
          lines for a parser you choose. The statistics below describe the <strong>whole</strong>{' '}
          planned window. The preview and download are a bounded sample — rendering every event of
          a multi-week baseline is a minutes-long CPU job and belongs on the CLI, not in a
          sandboxed iframe. Use <code>npm run baseline</code> for the full-size artifact.
        </Alert>
      </div>

      {indexError && (
        <div className="col-full">
          <Alert appearance="danger" title="Could not load the parser catalogue">
            {indexError}
          </Alert>
        </div>
      )}

      {/* --- module: baseline shape --- */}
      <div className="col-half">
        <Card>
          <Card.Header>
            <Card.Title>Baseline shape</Card.Title>
            <Card.Description>
              The seed makes a run reproducible. Each identity is seeded from{' '}
              <code>seed:user</code> independently, so changing the roster never shifts anyone
              else&apos;s behaviour.
            </Card.Description>
          </Card.Header>
          <Card.Content>
            <div className="field-stack">
              <TextField
                label="Seed"
                helperText={
                  seed.trim()
                    ? 'Any string. The same seed reproduces the same baseline exactly.'
                    : 'A seed is required — without one a run is not reproducible.'
                }
                appearance={seed.trim() ? 'default' : 'danger'}
                value={seed}
                onChange={setSeed}
              />
              <div className="field-row">
                <NumberField
                  label="Window (days)"
                  helperText="Ends now."
                  value={days}
                  min={1}
                  max={90}
                  onChange={(v) => setDays(v || 1)}
                />
                <NumberField
                  label="Events per working day"
                  helperText="For a typical identity."
                  value={eventsPerDay}
                  min={1}
                  max={500}
                  onChange={(v) => setEventsPerDay(v || 1)}
                />
                <NumberField
                  label="Rare tail (%)"
                  helperText="Legitimate but unusual."
                  value={rarityPct}
                  min={0}
                  max={20}
                  step={0.5}
                  onChange={(v) => setRarityPct(v ?? 0)}
                />
              </div>
              <Text variant="body-xs-normal" color="secondary" FORCE__className="text-block">
                The rare tail is load-bearing, not decoration. With no legitimate anomalies a model
                gets no false-positive rate to calibrate against, every unusual event scores
                maximum, and a reviewer cannot tell real signal from a detection that alarms on
                everything.
              </Text>
            </div>
          </Card.Content>
        </Card>
      </div>

      {/* --- module: render target --- */}
      <div className="col-half">
        <Card>
          <Card.Header>
            <Card.Title>Render as</Card.Title>
            <Card.Description>
              Pick the parser whose log format the baseline should be written in. Search by parser
              name, vendor, product or data type.
            </Card.Description>
          </Card.Header>
          <Card.Content>
            <div className="field-stack">
              <TextField
                label="Search the parser catalogue"
                helperText="Parser name, vendor, product or data type. Two characters minimum."
                placeholder={index ? 'okta, cloudtrail, windows…' : 'loading catalogue…'}
                value={query}
                onChange={setQuery}
                disabled={!index}
              />
              {def && selected && (
                <Text FORCE__className="text-block">
                  <Tag color="criblTeal" size="sm">
                    {def.name}
                  </Tag>{' '}
                  <Text variant="body-xs-normal" color="secondary">
                    {def.vendor} / {def.product} · {def.conditions.length} conditions ·{' '}
                    {def.fields.length} field patterns
                  </Text>
                </Text>
              )}
              {query.trim().length >= 2 && (
                <div className="parser-list">
                  {hits.length === 0 && (
                    <Text variant="body-xs-normal" color="secondary" FORCE__className="text-block">
                      No parser matches &ldquo;{query}&rdquo;.
                    </Text>
                  )}
                  {hits.map((row) => (
                    <button
                      key={row.name}
                      type="button"
                      className="parser-row"
                      aria-selected={selected?.name === row.name}
                      onClick={() => pick(row)}
                    >
                      <Text FORCE__className="text-block">{row.name}</Text>
                      <Text variant="body-xs-normal" color="secondary" FORCE__className="parser-row-meta">
                        {row.vendor} / {row.product} · {row.nConditions} conditions ·{' '}
                        {row.nFields} fields
                      </Text>
                    </button>
                  ))}
                </div>
              )}
              <NumberField
                label="Lines to render"
                helperText={`Preview and download size. Capped at ${RENDER_MAX.toLocaleString()}.`}
                value={renderCap}
                min={10}
                max={RENDER_MAX}
                step={10}
                onChange={(v) => setRenderCap(Math.min(RENDER_MAX, Math.max(10, v || 10)))}
              />
            </div>
          </Card.Content>
        </Card>
      </div>

      {error && (
        <div className="col-full">
          <Alert appearance="danger" title="Could not generate">
            {error}
          </Alert>
        </div>
      )}

      {/* --- action row: secondary then primary, right-aligned --- */}
      <div className="col-full">
        <div className="action-row">
          {busy && (
            <Progress
              aria-label="Rendering baseline"
              value={Math.round(progress * 100)}
              size="sm"
            />
          )}
          <Button variant="secondary" onClick={reset} disabled={busy}>
            Reset
          </Button>
          <Button variant="primary" onClick={generate} disabled={busy || !def || !seed.trim()}>
            {busy ? 'Generating…' : 'Generate baseline'}
          </Button>
        </div>
      </div>

      {/* --- results --- */}
      {summary && (
        <div className="col-full">
          <Card>
            <Card.Header>
              <Card.Title>Planned window</Card.Title>
              <Card.Description>
                Measured across all {summary.events.toLocaleString()} planned events, not the
                rendered sample. These are descriptive statistics — they report what was produced
                rather than asserting it is realistic.
              </Card.Description>
            </Card.Header>
            <Card.Content>
              <div className="stat-grid">
                <div className="stat">
                  <Text variant="body-xs-normal" color="secondary">Events</Text>
                  <Text variant="metric-md" FORCE__className="stat-value">
                    {summary.events.toLocaleString()}
                  </Text>
                  <Text variant="body-xs-normal" color="secondary" FORCE__className="stat-note">
                    in {summary.sessions.toLocaleString()} sessions
                  </Text>
                </div>
                <div className="stat">
                  <Text variant="body-xs-normal" color="secondary">Identities</Text>
                  <Text variant="metric-md" FORCE__className="stat-value">
                    {summary.identities}
                  </Text>
                  <Text variant="body-xs-normal" color="secondary" FORCE__className="stat-note">
                    of {ROSTER.length} in the roster
                  </Text>
                </div>
                <div className="stat">
                  <Text variant="body-xs-normal" color="secondary">Inside working hours</Text>
                  <Text variant="metric-md" FORCE__className="stat-value">
                    {pct(summary.inWorkHours)}
                  </Text>
                  <Text variant="body-xs-normal" color="secondary" FORCE__className="stat-note">
                    each in their own time zone
                  </Text>
                </div>
                <div className="stat">
                  <Text variant="body-xs-normal" color="secondary">Gap variability (CV)</Text>
                  <Text variant="metric-md" FORCE__className="stat-value">
                    {summary.gapCv.toFixed(2)}
                  </Text>
                  <Text variant="body-xs-normal" color="secondary" FORCE__className="stat-note">
                    &gt;1 clustered · ~0 metronome
                  </Text>
                </div>
                <div className="stat">
                  <Text variant="body-xs-normal" color="secondary">Rare but legitimate</Text>
                  <Text variant="metric-md" FORCE__className="stat-value">
                    {pct(summary.rare / Math.max(1, summary.events))}
                  </Text>
                  <Text variant="body-xs-normal" color="secondary" FORCE__className="stat-note">
                    {summary.rareByKind['off-hours']} off-hours ·{' '}
                    {summary.rareByKind['unfamiliar-host']} unfamiliar host ·{' '}
                    {summary.rareByKind['foreign-subnet']} foreign subnet
                  </Text>
                </div>
              </div>

              <div className="stack-sm">
                <Text variant="body-xs-normal" color="secondary" FORCE__className="text-block">
                  The coefficient of variation is the statistic that matters most here. Attack
                  scenarios in the sibling app are spaced exactly — their CV is near zero, and that
                  regularity is itself the detection signal. A baseline has to be the opposite, or
                  the two are indistinguishable in shape.
                </Text>
              </div>
            </Card.Content>
          </Card>
        </div>
      )}

      {summary && summary.perUser.length > 0 && (
        <div className="col-half">
          <Card>
            <Card.Header>
              <Card.Title>Busiest identities</Card.Title>
              <Card.Description>
                Volume is long-tailed on purpose, and each identity concentrates on one habitual
                host — both are properties a UEBA model learns and an attack then violates.
              </Card.Description>
            </Card.Header>
            <Card.Content>
              <Table
                aria-label="Busiest identities in the planned baseline"
                columns={userColumns}
                visibleColumns={['user', 'events', 'topHost', 'share']}
                density="compact"
                items={summary.perUser.slice(0, 10).map((u) => ({
                  id: u.user,
                  user: u.user,
                  events: u.events.toLocaleString(),
                  topHost: u.topHost,
                  share: pct(u.hostShare),
                }))}
              />
            </Card.Content>
          </Card>
        </div>
      )}

      {rendered && (
        <div className="col-half">
          <Card>
            <Card.Header>
              <Card.Title>Rendering into {def?.name}</Card.Title>
              <Card.Description>
                Nothing is assumed: every rendered line is re-tested against the parser&apos;s own
                patterns. A pinned identity is only a <em>preferred</em> candidate and is still
                gated by the field&apos;s regex, so it can never fabricate a line the parser would
                reject.
              </Card.Description>
            </Card.Header>
            <Card.Content>
              <div className="stat-grid">
                <div className="stat">
                  <Text variant="body-xs-normal" color="secondary">Conditions satisfied</Text>
                  <Text variant="metric-md" FORCE__className="stat-value">
                    {pct(rendered.conditionsOk)}
                  </Text>
                  <Text variant="body-xs-normal" color="secondary" FORCE__className="stat-note">
                    mandatory — a line is only valid if all pass
                  </Text>
                </div>
                <div className="stat">
                  <Text variant="body-xs-normal" color="secondary">Mean field coverage</Text>
                  <Text variant="metric-md" FORCE__className="stat-value">
                    {pct(rendered.coverage)}
                  </Text>
                  <Text variant="body-xs-normal" color="secondary" FORCE__className="stat-note">
                    opportunistic — a quality score, not pass/fail
                  </Text>
                </div>
              </div>
              <div className="stack-sm">
                <Table
                  aria-label="Identity pinning outcome per entity role"
                  columns={pinColumns}
                  visibleColumns={['role', 'landed', 'rejected', 'unapplied']}
                  density="compact"
                  items={rendered.pinning.map((p) => ({
                    id: p.role,
                    role: p.role,
                    landed: pct(p.landed),
                    rejected: pct(p.rejected),
                    unapplied: pct(p.unapplied),
                  }))}
                />
              </div>
              <div className="stack-sm">
                <Text variant="body-xs-normal" color="secondary" FORCE__className="text-block">
                  &ldquo;Never captured&rdquo; is kept separate from &ldquo;rejected&rdquo; on
                  purpose: a role this parser simply has no field for is not the same failure as
                  one whose value a field regex refused, and collapsing them would hide which
                  happened.
                </Text>
              </div>
            </Card.Content>
          </Card>
        </div>
      )}

      {rendered && (
        <div className="col-full">
          <Card>
            <Card.Header>
              <Card.Title>Sample</Card.Title>
              <Card.Description>
                {rendered.lines.length.toLocaleString()} lines
                {rendered.thinned && summary
                  ? ` thinned from ${summary.events.toLocaleString()} by dropping whole sessions, so the surviving bursts stay intact and the sample still spans the window`
                  : ''}
                . Highlighted rows are the rare-but-legitimate tail.
              </Card.Description>
              <Card.Action>
                <div className="toolbar">
                  <Button
                    variant="secondary"
                    onClick={() =>
                      download(fileName, rendered.lines.map((l) => l.line).join('\n') + '\n')
                    }
                  >
                    {`Download ${fileName}`}
                  </Button>
                </div>
              </Card.Action>
            </Card.Header>
            <Card.Content>
              <pre className="events-log">
                {rendered.lines.slice(0, 200).map((l, i) => (
                  <div key={i} className={l.rare ? 'rare' : undefined}>
                    <span className="ln">{String(i + 1).padStart(4, ' ')}</span>
                    {l.line}
                  </div>
                ))}
              </pre>
              {rendered.lines.length > 200 && (
                <div className="stack-sm">
                  <Text variant="body-xs-normal" color="secondary" FORCE__className="text-block">
                    Showing the first 200 of {rendered.lines.length.toLocaleString()} rendered
                    lines. The download contains all of them.
                  </Text>
                </div>
              )}
              <div className="stack-sm">
                <Text variant="body-xs-normal" color="secondary" FORCE__className="text-block">
                  For the full-size artifact, run this from the workspace root:
                </Text>
                <pre className="events-log">{cliCommand}</pre>
              </div>
            </Card.Content>
          </Card>
        </div>
      )}
    </div>
  )
}
