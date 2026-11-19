/**
 * Destination configuration, dry run, and firing.
 *
 * Dry run is not a convenience here. The wire details could not be verified
 * against Cribl's docs, and the token is injected out of sight by the proxy
 * layer, so the operator needs to see the exact bytes before anything is sent
 * to a live instance.
 */
import { useMemo, useState } from 'react'
import { getCriblApiUrl, getCriblAuthToken, inPlatform, PACK_ID } from '../cribl'
import {
  TRANSPORTS,
  deliver,
  makeRunId,
  toOutbound,
  transportById,
  type DeliveryResult,
  type OutboundRequest,
} from '../engine/transport'
import type { ScenarioEvent } from '../engine/scenario'

type Mode = 'proxy' | 'direct'

function download(name: string, text: string) {
  const blob = new Blob([text], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}

export default function FirePanel({
  scenarioId,
  events,
  lines,
}: {
  scenarioId: string
  events: ScenarioEvent[]
  lines: string[]
}) {
  const [transportId, setTransportId] = useState(TRANSPORTS[0].id)
  const [mode, setMode] = useState<Mode>(inPlatform() ? 'proxy' : 'direct')
  const [proxyName, setProxyName] = useState('hec')
  const [directUrl, setDirectUrl] = useState('')
  const [directToken, setDirectToken] = useState('')
  const [index, setIndex] = useState('')
  const [sourcetype, setSourcetype] = useState('')
  const [batchSize, setBatchSize] = useState(10)
  const [runId, setRunId] = useState(() => makeRunId(scenarioId))
  const [showDry, setShowDry] = useState(false)
  const [results, setResults] = useState<DeliveryResult[] | null>(null)
  const [sending, setSending] = useState(false)

  const transport = transportById(transportId) ?? TRANSPORTS[0]
  const outbound = useMemo(() => toOutbound(events, lines), [events, lines])

  const requests: OutboundRequest[] = useMemo(
    () =>
      transport.build(outbound, {
        runId,
        batchSize: Math.max(1, batchSize),
        index: index.trim() || undefined,
        sourcetype: sourcetype.trim() || undefined,
      }),
    [transport, outbound, runId, batchSize, index, sourcetype],
  )

  const baseUrl =
    mode === 'proxy'
      ? `${getCriblApiUrl()}/p/${PACK_ID}/proxy/${proxyName}`
      : directUrl.trim()

  const extraHeaders: Record<string, string> =
    mode === 'proxy'
      ? { Authorization: `Bearer ${getCriblAuthToken()}` }
      : directToken.trim()
        ? { Authorization: `Splunk ${directToken.trim()}` }
        : {}

  const canSend = outbound.length > 0 && Boolean(baseUrl)

  async function fire() {
    setSending(true)
    setResults(null)
    try {
      setResults(await deliver(requests, baseUrl, extraHeaders))
    } finally {
      setSending(false)
    }
  }

  const dryText = requests
    .map((r, i) => {
      const shown = { ...r.headers, ...extraHeaders }
      // Never print a credential, even in a local dry run.
      if (shown.Authorization) shown.Authorization = shown.Authorization.replace(/\S+$/, '<redacted>')
      const head = Object.entries(shown).map(([k, v]) => `${k}: ${v}`).join('\n')
      return `# request ${i + 1} of ${requests.length} — ${r.eventCount} event(s)\n${r.method} ${baseUrl || '<base url not set>'}${r.path}\n${head}\n\n${r.body}`
    })
    .join('\n\n' + '-'.repeat(72) + '\n\n')

  const accepted = results?.filter((r) => r.ok).reduce((n, r) => n + r.request.eventCount, 0) ?? 0
  const failedReqs = results?.filter((r) => !r.ok) ?? []

  return (
    <section className="block">
      <h3>Inject into Cribl</h3>

      <div className="fire-grid">
        <label>
          <span>transport</span>
          <select value={transportId} onChange={(e) => setTransportId(e.target.value)}>
            {TRANSPORTS.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
        </label>
        <label>
          <span>route</span>
          <select value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
            <option value="proxy">pack proxy (token stays server-side)</option>
            <option value="direct">direct URL (local testing)</option>
          </select>
        </label>
        {mode === 'proxy' ? (
          <label>
            <span>proxy name (from proxies.yml)</span>
            <input value={proxyName} onChange={(e) => setProxyName(e.target.value)} />
          </label>
        ) : (
          <>
            <label>
              <span>HEC base URL (no /services/... path)</span>
              <input
                value={directUrl}
                placeholder="https://host:8088"
                onChange={(e) => setDirectUrl(e.target.value)}
              />
            </label>
            <label>
              <span>HEC token (not persisted)</span>
              <input
                type="password"
                value={directToken}
                onChange={(e) => setDirectToken(e.target.value)}
              />
            </label>
          </>
        )}
        <label>
          <span>index (optional)</span>
          <input value={index} onChange={(e) => setIndex(e.target.value)} placeholder="(source default)" />
        </label>
        <label>
          <span>sourcetype override (optional)</span>
          <input value={sourcetype} onChange={(e) => setSourcetype(e.target.value)} placeholder="(per-event dataType)" />
        </label>
        <label>
          <span>events per request</span>
          <input type="number" min={1} max={500} value={batchSize}
            onChange={(e) => setBatchSize(Number(e.target.value) || 1)} />
        </label>
        <label>
          <span>run id</span>
          <input value={runId} onChange={(e) => setRunId(e.target.value)} />
        </label>
      </div>

      <div className="note" style={{ marginTop: 12 }}>
        {transport.requires} Every event carries <code>fields.datagen_run_id</code>, so a
        second firing of the same scenario stays distinguishable from the first — search
        on <code>{runId}</code> to isolate this chain.
      </div>

      {mode === 'direct' && (
        <div className="note warn" style={{ marginTop: 10 }}>
          A direct call is subject to the browser's CORS policy and sends the HEC token
          from the page. Fine against a local instance; use the pack proxy in production.
        </div>
      )}

      {mode === 'proxy' && !inPlatform() && (
        <div className="note warn" style={{ marginTop: 10 }}>
          <code>CRIBL_API_URL</code> is not set, so the platform is not injecting it — this
          page is running outside the pack. The proxy path would resolve against the dev
          server rather than Cribl and fail. Use <strong>direct URL</strong> for local
          testing, or load the built pack inside the platform.
        </div>
      )}

      <div className="controls" style={{ marginTop: 14 }}>
        <button className="btn" onClick={() => setShowDry(!showDry)}>
          {showDry ? 'Hide' : 'Dry run —'} exact payload ({requests.length} request
          {requests.length === 1 ? '' : 's'}, {outbound.length} events)
        </button>
        <button className="btn primary" disabled={!canSend || sending} onClick={() => void fire()}>
          {sending ? 'Firing…' : `Fire ${outbound.length} events`}
        </button>
        <button className="btn" onClick={() => setRunId(makeRunId(scenarioId))}>New run id</button>
        <button className="btn" onClick={() => download(`${runId}.payload.txt`, dryText)}>
          Download payload
        </button>
      </div>

      {showDry && <pre className="events" style={{ maxHeight: 420 }}>{dryText}</pre>}

      {results && (
        <div className={`note ${failedReqs.length ? 'warn' : ''}`} style={{ marginTop: 14 }}>
          <strong>
            {accepted} of {outbound.length} events accepted
            {failedReqs.length > 0 && ` · ${failedReqs.length} request(s) failed`}
          </strong>
          {/* Partial delivery is a real outcome and is not rounded up to success. */}
          <ul className="plain" style={{ marginTop: 8 }}>
            {results.map((r, i) => (
              <li key={i} className={r.ok ? '' : 'err'}>
                request {i + 1} · {r.request.eventCount} event(s) ·{' '}
                {r.ok ? `HTTP ${r.status}` : r.error ?? `HTTP ${r.status}`}
                {r.responseBody && !r.ok ? ` · ${r.responseBody}` : ''}
              </li>
            ))}
          </ul>
          {failedReqs.some((r) => r.error) && (
            <div style={{ marginTop: 8 }}>
              A network-level error here is indistinguishable from a CORS rejection in the
              browser. Check the destination is reachable and, in direct mode, that it
              returns permissive CORS headers.
            </div>
          )}
        </div>
      )}
    </section>
  )
}
