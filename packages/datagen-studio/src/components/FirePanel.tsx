/**
 * Destination configuration, dry run, and firing.
 *
 * Dry run is not a convenience here. The wire details could not be verified
 * against Cribl's docs, so the operator needs to see the exact bytes before
 * anything is sent to a live instance.
 *
 * On the Cribl Apps platform there is no "proxy name" or manual auth header to
 * configure in this app at all: the platform intercepts every fetch() call and
 * transparently rewrites + authenticates any request to a domain declared in
 * config/proxies.yml. So this component just calls fetch() with the real HEC
 * URL, exactly as it would outside Cribl — the app never sees or handles a
 * token. Outside the platform (npm run dev), there is no interception, so a
 * direct browser fetch to that URL is subject to real CORS from the HEC host
 * itself; a local-testing-only token field is offered for that case, clearly
 * separated from the normal path.
 */
import { useMemo, useState } from 'react'
import { Alert, Button, NumberField, Pill, SelectField, Table, Text, TextField, defineColumns } from '@capra/core'
import { inPlatform } from '@cribl-datagen/app-kit/cribl'
import {
  TRANSPORTS,
  deliver,
  makeRunId,
  toOutbound,
  transportById,
  type DeliveryResult,
  type OutboundRequest,
} from '@cribl-datagen/engine/transport'
import type { ScenarioEvent } from '@cribl-datagen/engine/scenario'

function download(name: string, text: string) {
  const blob = new Blob([text], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}

interface ResultRow {
  [key: string]: unknown
  id: string
  request: string
  outcome: string
}
const resultColumns = defineColumns<ResultRow>([
  { id: 'request', label: 'Request' },
  { id: 'outcome', label: 'Outcome' },
])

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
  const [hecUrl, setHecUrl] = useState('')
  const [localTestToken, setLocalTestToken] = useState('')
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

  const baseUrl = hecUrl.trim()
  // Only a local-dev convenience: inside the platform, auth is injected by the
  // proxy layer and this app never constructs an Authorization header itself.
  const extraHeaders: Record<string, string> =
    !inPlatform() && localTestToken.trim() ? { Authorization: `Splunk ${localTestToken.trim()}` } : {}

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
      return `# request ${i + 1} of ${requests.length} — ${r.eventCount} event(s)\n${r.method} ${baseUrl || '<HEC URL not set>'}${r.path}\n${head}\n\n${r.body}`
    })
    .join('\n\n' + '-'.repeat(72) + '\n\n')

  const accepted = results?.filter((r) => r.ok).reduce((n, r) => n + r.request.eventCount, 0) ?? 0
  const failedReqs = results?.filter((r) => !r.ok) ?? []
  const resultRows: ResultRow[] = (results ?? []).map((r, i) => ({
    id: String(i),
    request: `#${i + 1} (${r.request.eventCount} events)`,
    outcome: r.ok ? `HTTP ${r.status}` : (r.error ?? `HTTP ${r.status}`) + (r.responseBody ? ` · ${r.responseBody}` : ''),
  }))

  return (
    <section className="block">
      <Text as="h3" variant="heading" FORCE__className="text-block">Inject into Cribl</Text>

      <div className="fire-grid">
        <SelectField
          label="Transport"
          items={TRANSPORTS.map((t) => ({ id: t.id, label: t.label }))}
          value={transportId}
          onChange={(v) => setTransportId(v != null ? String(v) : transportId)}
        />
        <TextField
          label="HEC base URL"
          helperText="No /services/... path — must match a domain declared in config/proxies.yml"
          value={hecUrl}
          onChange={setHecUrl}
        />
        {!inPlatform() && (
          <TextField
            label="Local testing token (dev only, not sent inside Cribl)"
            value={localTestToken}
            onChange={setLocalTestToken}
          />
        )}
        <TextField label="Index (optional)" helperText="Source default if empty" value={index} onChange={setIndex} />
        <TextField
          label="Sourcetype override (optional)"
          helperText="Per-event dataType if empty"
          value={sourcetype}
          onChange={setSourcetype}
        />
        <NumberField label="Events per request" value={batchSize} min={1} max={500} onChange={(v) => setBatchSize(v ?? 1)} />
        <TextField label="Run id" value={runId} onChange={setRunId} />
      </div>

      <Alert appearance="info">
        {transport.requires} Every event carries <code>fields.datagen_run_id</code>, so a
        second firing of the same scenario stays distinguishable from the first — search
        on <code>{runId}</code> to isolate this chain.
      </Alert>

      {!inPlatform() && (
        <Alert appearance="warning">
          This page is running outside the platform (<code>npm run dev</code>), where no
          proxy intercepts <code>fetch()</code>. A direct call to the HEC URL above is
          subject to real CORS from that host and may fail even though it would succeed
          once this app is installed in Cribl. The local testing token above is sent
          directly from this page and must never be a production credential.
        </Alert>
      )}

      <div className="toolbar">
        <Button variant="secondary" onClick={() => setShowDry(!showDry)}>
          {`${showDry ? 'Hide' : 'Dry run —'} exact payload (${requests.length} request${requests.length === 1 ? '' : 's'}, ${outbound.length} events)`}
        </Button>
        <Button variant="primary" disabled={!canSend || sending} onClick={() => void fire()}>
          {sending ? 'Firing…' : `Fire ${outbound.length} events`}
        </Button>
        <Button variant="secondary" onClick={() => setRunId(makeRunId(scenarioId))}>New run id</Button>
        <Button variant="secondary" onClick={() => download(`${runId}.payload.txt`, dryText)}>
          Download payload
        </Button>
      </div>

      {showDry && <pre className="events-log">{dryText}</pre>}

      {results && (
        <>
          <Alert appearance={failedReqs.length ? 'warning' : 'success'}>
            <strong>
              {accepted} of {outbound.length} events accepted
              {failedReqs.length > 0 && ` · ${failedReqs.length} request(s) failed`}
            </strong>
          </Alert>
          {/* Partial delivery is a real outcome and is not rounded up to success. */}
          <Table
            aria-label="Per-request delivery outcome"
            columns={resultColumns}
            visibleColumns={['request', 'outcome']}
            items={resultRows}
            density="compact"
          />
          {failedReqs.some((r) => r.error) && (
            <Pill appearance="default" variant="outline">
              A network-level error here is indistinguishable from a CORS rejection in the browser.
            </Pill>
          )}
        </>
      )}
    </section>
  )
}
