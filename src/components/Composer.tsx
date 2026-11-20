/**
 * Scenario composer.
 *
 * Edits the step list of the selected scenario, or builds one from scratch.
 * Feasibility and category coherence are shown while editing, because both
 * failure modes are invisible until generate time otherwise — and both were
 * hit while authoring the built-in chains by hand.
 */
import { useMemo, useState } from 'react'
import {
  allCategories,
  reviewScenario,
  stepFeasibility,
  techniqueCoverage,
  techniqueOptions,
} from '../engine/compose'
import { ROLE_FIELDS, type EntityRole } from '../engine/entities'
import type { MitreIndex, Scenario, ScenarioStep } from '../engine/scenario'

const ROLES = Object.keys(ROLE_FIELDS) as EntityRole[]
const STORAGE_KEY = 'datagen-studio.custom-scenarios'

export function loadCustomScenarios(): Scenario[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? (JSON.parse(raw) as Scenario[]) : []
  } catch {
    return []
  }
}

export function saveCustomScenarios(list: Scenario[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list))
  } catch {
    /* storage may be unavailable; the export button is the fallback */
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
      <h3>Compose steps</h3>

      <div className="fire-grid" style={{ marginBottom: 14 }}>
        <label>
          <span>name</span>
          <input value={scenario.name} onChange={(e) => onChange({ ...scenario, name: e.target.value })} />
        </label>
        <label>
          <span>id (used for filenames and run ids)</span>
          <input value={scenario.id} onChange={(e) => onChange({ ...scenario, id: e.target.value })} />
        </label>
      </div>
      <label className="full">
        <span>description</span>
        <textarea
          className="desc"
          rows={2}
          value={scenario.description}
          onChange={(e) => onChange({ ...scenario, description: e.target.value })}
        />
      </label>

      {(review.infeasible.length > 0 || review.incoherent.length > 0 || review.disordered) && (
        <div className="note warn" style={{ margin: '14px 0' }}>
          {review.infeasible.map((p) => (
            <div key={p.index}>
              <strong>step {p.index + 1}</strong> will produce nothing — {p.message}
            </div>
          ))}
          {review.incoherent.map((c) => (
            <div key={c.category} style={{ marginTop: 6 }}>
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
            <div style={{ marginTop: 6 }}>
              Offsets are not in descending order, so the chain does not run forward in
              time. <button className="link" onClick={normalizeOffsets}>Re-space evenly</button>
            </div>
          )}
        </div>
      )}

      <div className="steps-table">
        {scenario.steps.map((s, i) => {
          const f = stepFeasibility(mitre, s)
          const cov = techniqueCoverage(mitre, s.technique)
          return (
            <div key={i} className={`step-row${f.ok ? '' : ' bad'}`}>
              <div className="row-head">
                <span className="idx">{i + 1}</span>
                <input
                  className="lbl"
                  value={s.label}
                  placeholder="what this step represents"
                  onChange={(e) => patchStep(i, { label: e.target.value })}
                />
                <button className="link" onClick={() => move(i, -1)} disabled={i === 0}>↑</button>
                <button className="link" onClick={() => move(i, 1)} disabled={i === scenario.steps.length - 1}>↓</button>
                <button className="link" onClick={() => removeStep(i)}>remove</button>
              </div>

              <div className="row-fields">
                <label>
                  <span>technique</span>
                  <select value={s.technique} onChange={(e) => patchStep(i, { technique: e.target.value })}>
                    {techniques.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                  </select>
                </label>
                <label>
                  <span>category</span>
                  <select value={s.category} onChange={(e) => patchStep(i, { category: e.target.value })}>
                    {/* Categories that can observe this technique come first,
                        with their parser counts, so a dead end is visible. */}
                    {cov.map((c) => (
                      <option key={c.category} value={c.category}>
                        {c.category} — {c.parsers} parsers, {c.products} products
                      </option>
                    ))}
                    {categories.filter((c) => !cov.some((x) => x.category === c)).map((c) => (
                      <option key={c} value={c}>{c} — no coverage</option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>offset (s before trigger)</span>
                  <input type="number" min={0} value={s.offsetSec}
                    onChange={(e) => patchStep(i, { offsetSec: Number(e.target.value) || 0 })} />
                </label>
                <label>
                  <span>repeat (burst size)</span>
                  <input type="number" min={1} max={200} value={s.repeat ?? 1}
                    onChange={(e) => patchStep(i, { repeat: Math.max(1, Number(e.target.value) || 1) })} />
                </label>
                <label>
                  <span>spread (s across burst)</span>
                  <input type="number" min={0} value={s.spreadSec ?? 0}
                    disabled={(s.repeat ?? 1) < 2}
                    onChange={(e) => patchStep(i, { spreadSec: Number(e.target.value) || 0 })} />
                </label>
                <label>
                  <span>pin a parser (optional)</span>
                  <input value={s.parser ?? ''} placeholder="(resolve from technique)"
                    onChange={(e) => patchStep(i, { parser: e.target.value || undefined })} />
                </label>
              </div>

              <div className="row-vary">
                <span className="lab">vary per event:</span>
                {ROLES.map((r) => {
                  const on = (s.vary ?? []).includes(r)
                  return (
                    <button
                      key={r}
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
                  <span className="ok">
                    {f.parsers} parser{f.parsers === 1 ? '' : 's'} · {f.products} product
                    {f.products === 1 ? '' : 's'}
                    {(s.repeat ?? 1) > 1 && ` · emits ${s.repeat} events`}
                  </span>
                ) : (
                  <span className="bad">{f.message}</span>
                )}
              </div>
            </div>
          )
        })}
      </div>

      <div className="controls" style={{ marginTop: 14 }}>
        <button className="btn" onClick={addStep}>Add step</button>
        <button className="btn" onClick={normalizeOffsets}>Re-space offsets</button>
        <button className="btn primary" onClick={() => onSave(scenario)}>
          Save to this browser
        </button>
        <button className="btn" onClick={() => download(`${scenario.id}.json`, JSON.stringify(scenario, null, 2))}>
          Export JSON
        </button>
        <label className="btn" style={{ cursor: 'pointer' }}>
          Import JSON
          <input type="file" accept="application/json" style={{ display: 'none' }}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void importJson(f) }} />
        </label>
        <button className="btn" onClick={onClose}>Done</button>
      </div>
      <div className="note" style={{ marginTop: 10 }}>
        {review.totalEvents} event{review.totalEvents === 1 ? '' : 's'} across{' '}
        {scenario.steps.length} step{scenario.steps.length === 1 ? '' : 's'}. Saving keeps
        the scenario in this browser only; export the JSON to move it elsewhere or commit
        it alongside the built-ins.
      </div>
      {importError && <div className="err" style={{ marginTop: 8 }}>Import failed: {importError}</div>}
    </section>
  )
}
