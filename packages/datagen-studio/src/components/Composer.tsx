/**
 * Scenario composer.
 *
 * Edits the step list of the selected scenario, or builds one from scratch.
 * Feasibility and category coherence are shown while editing, because both
 * failure modes are invisible until generate time otherwise — and both were
 * hit while authoring the built-in chains by hand.
 */
import { useMemo, useState } from 'react'
import { Alert, Button, NumberField, SelectField, Text, TextArea, TextField } from '@capra/core'
import {
  allCategories,
  reviewScenario,
  stepFeasibility,
  techniqueCoverage,
  techniqueOptions,
} from '@cribl-datagen/engine/compose'
import { ROLE_FIELDS, type EntityRole } from '@cribl-datagen/engine/entities'
import { kvUrl } from '@cribl-datagen/app-kit/cribl'
import type { MitreIndex, Scenario, ScenarioStep } from '@cribl-datagen/engine/scenario'

const ROLES = Object.keys(ROLE_FIELDS) as EntityRole[]
const KV_KEY = 'custom-scenarios'

/**
 * This app's own KV store, not browser storage. Browser storage
 * (localStorage/sessionStorage/IndexedDB/cookies) is explicitly disallowed
 * for app data on this platform: this app runs in a sandboxed iframe where
 * such storage can be partitioned or cleared, and it is never shared across
 * devices or sessions. Saved scenarios genuinely need to persist, so they
 * belong in the KV store.
 */
export async function loadCustomScenarios(): Promise<Scenario[]> {
  try {
    const res = await fetch(kvUrl(KV_KEY))
    if (res.status === 404) return []
    if (!res.ok) throw new Error(`kvstore GET: HTTP ${res.status}`)
    const value = (await res.json()) as Scenario[] | null
    return Array.isArray(value) ? value : []
  } catch {
    return []
  }
}

export async function saveCustomScenarios(list: Scenario[]): Promise<void> {
  try {
    await fetch(kvUrl(KV_KEY), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(list),
    })
  } catch {
    /* KV store may be unreachable outside the platform; Export JSON is the fallback */
  }
}

export function blankScenario(): Scenario {
  return {
    id: `custom-${Date.now().toString(36)}`,
    name: 'New scenario',
    description: '',
    steps: [
      { technique: 'T1078', category: 'identity', label: 'Valid account used', offsetSec: 1800 },
      { technique: 'T1190', category: 'web', label: 'Exploit attempt', offsetSec: 600 },
    ],
  }
}

function download(name: string, text: string) {
  const blob = new Blob([text], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}

export default function Composer({
  mitre,
  scenario,
  onChange,
  onSave,
  onClose,
}: {
  mitre: MitreIndex
  scenario: Scenario
  onChange: (next: Scenario) => void
  onSave: (next: Scenario) => void
  onClose: () => void
}) {
  const [importError, setImportError] = useState<string | null>(null)
  const techniques = useMemo(() => techniqueOptions(mitre), [mitre])
  const categories = useMemo(() => allCategories(mitre), [mitre])
  const review = useMemo(() => reviewScenario(mitre, scenario), [mitre, scenario])

  function patchStep(i: number, patch: Partial<ScenarioStep>) {
    const steps = scenario.steps.map((s, k) => (k === i ? { ...s, ...patch } : s))
    onChange({ ...scenario, steps })
  }

  function addStep() {
    const last = scenario.steps[scenario.steps.length - 1]
    onChange({
      ...scenario,
      steps: [
        ...scenario.steps,
        {
          technique: 'T1078',
          category: 'identity',
          label: 'New step',
          // Place it after the last one in time, i.e. a smaller offset.
          offsetSec: Math.max(0, (last?.offsetSec ?? 600) - 300),
        },
      ],
    })
  }

  function removeStep(i: number) {
    onChange({ ...scenario, steps: scenario.steps.filter((_s, k) => k !== i) })
  }

  function move(i: number, delta: number) {
    const j = i + delta
    if (j < 0 || j >= scenario.steps.length) return
    const steps = [...scenario.steps]
    ;[steps[i], steps[j]] = [steps[j], steps[i]]
    onChange({ ...scenario, steps })
  }

  /** Re-space offsets so the chain is strictly ordered, keeping total span. */
  function normalizeOffsets() {
    const n = scenario.steps.length
    if (!n) return
    const span = Math.max(...scenario.steps.map((s) => s.offsetSec), 600)
    const steps = scenario.steps.map((s, i) => ({
      ...s,
      offsetSec: Math.round((span * (n - 1 - i)) / Math.max(1, n - 1)),
    }))
    onChange({ ...scenario, steps })
  }

  async function importJson(file: File) {
    setImportError(null)
    try {
      const parsed = JSON.parse(await file.text()) as Scenario
      if (!parsed.steps?.length) throw new Error('no steps in file')
      onChange({ ...parsed, id: parsed.id || blankScenario().id })
    } catch (e) {
      setImportError((e as Error).message)
    }
  }

  return (
    <section className="block composer">
      <Text as="h3" variant="heading" FORCE__className="text-block">Compose steps</Text>

      <div className="fire-grid">
        <TextField label="Name" value={scenario.name} onChange={(v) => onChange({ ...scenario, name: v })} />
        <TextField
          label="Id (used for filenames and run ids)"
          value={scenario.id}
          onChange={(v) => onChange({ ...scenario, id: v })}
        />
      </div>
      <TextArea
        label="Description"
        value={scenario.description}
        onChange={(v) => onChange({ ...scenario, description: v })}
        autoSize={{ minRows: 2, maxRows: 4 }}
      />

      {(review.infeasible.length > 0 || review.incoherent.length > 0 || review.disordered) && (
        <Alert appearance="warning" title="Review before generating">
          {review.infeasible.map((p) => (
            <div key={p.index}>
              <strong>step {p.index + 1}</strong> will produce nothing — {p.message}
            </div>
          ))}
          {review.incoherent.map((c) => (
            <div key={c.category} className="stack-sm">
              <strong>{c.category}</strong> is used by steps{' '}
              {c.stepIndexes.map((i) => i + 1).join(', ')} but <strong>no single product
              observes all of them</strong>, so the scenario will draw from two vendors of
              the same type.
              {c.outliers.length > 0 && (
                <> Dropping or re-categorising step{c.outliers.length > 1 ? 's' : ''}{' '}
                  {c.outliers.map((i) => i + 1).join(', ')} would fix it.</>
              )}
            </div>
          ))}
          {review.disordered && (
            <div className="stack-sm">
              Offsets are not in descending order, so the chain does not run forward in time.{' '}
              <Button variant="secondary" size="sm" onClick={normalizeOffsets}>Re-space evenly</Button>
            </div>
          )}
        </Alert>
      )}

      <div className="steps-stack">
        {scenario.steps.map((s, i) => {
          const f = stepFeasibility(mitre, s)
          const cov = techniqueCoverage(mitre, s.technique)
          // Categories that can observe this technique come first, with their
          // parser counts, so a dead end is visible before it is picked.
          const categoryItems = [
            ...cov.map((c) => ({ id: c.category, label: `${c.category} — ${c.parsers} parsers, ${c.products} products` })),
            ...categories.filter((c) => !cov.some((x) => x.category === c)).map((c) => ({ id: c, label: `${c} — no coverage` })),
          ]
          return (
            <div key={i} className={`step-row${f.ok ? '' : ' bad'}`}>
              <div className="row-head">
                <Text as="span" variant="code">{i + 1}</Text>
                <TextField
                  label={`Step ${i + 1} label`}
                  value={s.label}
                  onChange={(v) => patchStep(i, { label: v })}
                />
                <Button variant="secondary" size="sm" disabled={i === 0} onClick={() => move(i, -1)}>↑</Button>
                <Button variant="secondary" size="sm" disabled={i === scenario.steps.length - 1} onClick={() => move(i, 1)}>↓</Button>
                <Button variant="secondary" size="sm" onClick={() => removeStep(i)}>Remove</Button>
              </div>

              <div className="row-fields">
                <SelectField
                  label="Technique"
                  items={techniques.map((t) => ({ id: t.id, label: t.label }))}
                  value={s.technique}
                  onChange={(v) => patchStep(i, { technique: v != null ? String(v) : s.technique })}
                />
                <SelectField
                  label="Category"
                  items={categoryItems}
                  value={s.category}
                  onChange={(v) => patchStep(i, { category: v != null ? String(v) : s.category })}
                />
                <NumberField
                  label="Offset (s before trigger)"
                  value={s.offsetSec}
                  min={0}
                  onChange={(v) => patchStep(i, { offsetSec: v ?? 0 })}
                />
                <NumberField
                  label="Repeat (burst size)"
                  value={s.repeat ?? 1}
                  min={1}
                  max={200}
                  onChange={(v) => patchStep(i, { repeat: Math.max(1, v ?? 1) })}
                />
                <NumberField
                  label="Spread (s across burst)"
                  value={s.spreadSec ?? 0}
                  min={0}
                  disabled={(s.repeat ?? 1) < 2}
                  onChange={(v) => patchStep(i, { spreadSec: v ?? 0 })}
                />
                <TextField
                  label="Pin a parser (optional)"
                  helperText="Resolved from technique + category if empty"
                  value={s.parser ?? ''}
                  onChange={(v) => patchStep(i, { parser: v || undefined })}
                />
              </div>

              <div className="row-vary">
                <Text as="span" FORCE__className="row-vary-label">vary per event:</Text>
                {ROLES.map((r) => {
                  const on = (s.vary ?? []).includes(r)
                  return (
                    <button
                      key={r}
                      type="button"
                      className={`chip${on ? ' on' : ''}`}
                      disabled={(s.repeat ?? 1) < 2}
                      onClick={() =>
                        patchStep(i, {
                          vary: on ? (s.vary ?? []).filter((x) => x !== r) : [...(s.vary ?? []), r],
                        })
                      }
                    >
                      {r}
                    </button>
                  )
                })}
              </div>

              <div className="row-status">
                {f.ok ? (
                  <Text as="span">
                    {f.parsers} parser{f.parsers === 1 ? '' : 's'} · {f.products} product
                    {f.products === 1 ? '' : 's'}
                    {(s.repeat ?? 1) > 1 && ` · emits ${s.repeat} events`}
                  </Text>
                ) : (
                  <Text as="span" FORCE__className="row-status-bad">{f.message}</Text>
                )}
              </div>
            </div>
          )
        })}
      </div>

      <div className="toolbar">
        <Button variant="secondary" onClick={addStep}>Add step</Button>
        <Button variant="secondary" onClick={normalizeOffsets}>Re-space offsets</Button>
        <Button variant="primary" onClick={() => onSave(scenario)}>Save to this browser</Button>
        <Button variant="secondary" onClick={() => download(`${scenario.id}.json`, JSON.stringify(scenario, null, 2))}>
          Export JSON
        </Button>
        <label className="btn-file">
          <Button variant="secondary" onClick={() => undefined}>Import JSON</Button>
          <input type="file" accept="application/json"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void importJson(f) }} />
        </label>
        <Button variant="secondary" onClick={onClose}>Done</Button>
      </div>
      <Text FORCE__className="text-block">
        {review.totalEvents} event{review.totalEvents === 1 ? '' : 's'} across{' '}
        {scenario.steps.length} step{scenario.steps.length === 1 ? '' : 's'}. Saving keeps
        the scenario in this app's own storage; export the JSON to move it elsewhere or
        commit it alongside the built-ins.
      </Text>
      {importError && <Alert appearance="danger">Import failed: {importError}</Alert>}
    </section>
  )
}
