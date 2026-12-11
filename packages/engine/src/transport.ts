/**
 * Pluggable transport for injecting a scenario into a Cribl instance.
 *
 * Only HTTP is implemented, and from the SPA that is not a preference: a static
 * page has no raw socket API, so TCP is unavailable. It is also the better fit
 * for a one-shot injection, because an HTTP response is an acknowledgement. A
 * raw TCP write tells you bytes left the process and nothing more, and silent
 * loss is the worst failure mode here — you would conclude a detection is
 * broken when the events never arrived.
 *
 * The adapter boundary exists because the wire details could not be verified
 * (Cribl's `sources-http` and `sources-http-raw` pages refuse automated
 * fetches), so the shape most likely to need correcting is isolated behind one
 * interface rather than spread through the UI.
 */
import type { ScenarioEvent } from './scenario'

/** One event as it will be handed to a transport. */
export interface OutboundEvent {
  /** The raw log line, exactly as the parser expects to see it. */
  line: string
  /** Event time in epoch milliseconds. */
  atMs: number
  /** Originating product, e.g. "Palo_Alto_Networks/GlobalProtect". */
  product: string
  /** Parser name, useful as a sourcetype. */
  parser: string
  dataType: string
}

export interface SendOptions {
  /** Correlates every event of one firing. */
  runId: string
  /** Splunk index to target, when the receiving source honours it. */
  index?: string
  /** Overrides the per-event sourcetype derivation. */
  sourcetype?: string
  /** Events per request. */
  batchSize: number
}

/** A request the caller is expected to perform, or to display for a dry run. */
export interface OutboundRequest {
  method: string
  /** Appended to whatever base the caller resolves (proxy path or direct URL). */
  path: string
  headers: Record<string, string>
  body: string
  /** How many events this request carries, for reporting. */
  eventCount: number
}

export interface Transport {
  id: string
  label: string
  /** What the operator needs to configure on the Cribl side. */
  requires: string
  build(events: OutboundEvent[], opts: SendOptions): OutboundRequest[]
}

/**
 * Splunk HEC, `/services/collector/event`.
 *
 * Chosen over `/raw` because `time` can be set per event. Scenario events are
 * deliberately back-dated across the window before the trigger, and that
 * spread *is* the attack chain — if the receiving source stamps arrival time
 * instead, every event collapses to one instant and the sequence is destroyed.
 * `/event` makes the timestamp explicit rather than depending on extraction.
 *
 * `event` is sent as a string so it lands in `_raw` verbatim, which is what the
 * parser definitions were reconstructed against.
 */
export const hecTransport: Transport = {
  id: 'hec',
  label: 'Splunk HEC (/services/collector/event)',
  requires:
    'A Splunk HEC source in Cribl Stream. The HEC token is injected by the ' +
    'pack proxy, so it never reaches the browser.',
  build(events, opts) {
    const out: OutboundRequest[] = []
    for (let i = 0; i < events.length; i += opts.batchSize) {
      const batch = events.slice(i, i + opts.batchSize)
      // HEC accepts newline-delimited JSON objects in one request body.
      const body = batch
        .map((e) =>
          JSON.stringify({
            // HEC expects epoch SECONDS, fractional allowed. Passing
            // milliseconds here would date every event to the year ~57000.
            time: e.atMs / 1000,
            source: e.product || 'datagen-studio',
            sourcetype: opts.sourcetype || e.dataType || e.parser,
            ...(opts.index ? { index: opts.index } : {}),
            event: e.line,
            fields: {
              datagen_run_id: opts.runId,
              datagen_parser: e.parser,
            },
          }),
        )
        .join('\n')
      out.push({
        method: 'POST',
        path: '/services/collector/event',
        headers: { 'Content-Type': 'application/json' },
        body,
        eventCount: batch.length,
      })
    }
    return out
  },
}

export const TRANSPORTS: Transport[] = [hecTransport]

export function transportById(id: string): Transport | undefined {
  return TRANSPORTS.find((t) => t.id === id)
}

/**
 * Identifier stamped into every event of one firing.
 *
 * Without it, firing the same scenario twice produces two indistinguishable
 * overlapping chains and no way to tell which events belong to which attempt.
 * Sortable prefix so runs order naturally, plus a short random suffix so two
 * firings in the same second stay distinct.
 */
export function makeRunId(scenarioId: string, now = new Date()): string {
  const ts = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
  const rand = Math.random().toString(36).slice(2, 6)
  return `${scenarioId}-${ts}-${rand}`
}

/** Scenario events (with any hand edits applied) in chronological order. */
export function toOutbound(events: ScenarioEvent[], lines: string[]): OutboundEvent[] {
  return events
    .map((e, i) => ({ e, line: lines[i] ?? e.line }))
    .filter((x) => x.line && x.e.def)
    .map((x) => ({
      line: x.line,
      atMs: x.e.atMs,
      product: x.e.product,
      parser: x.e.def!.name,
      dataType: x.e.def!.dataType,
    }))
    .sort((a, b) => a.atMs - b.atMs)
}

export interface DeliveryResult {
  request: OutboundRequest
  ok: boolean
  status?: number
  error?: string
  responseBody?: string
}

/**
 * Perform the requests against a resolved base URL.
 *
 * Each response is reported individually rather than collapsed into a single
 * success flag: a partial delivery is a real outcome, and treating it as
 * success would mean claiming a chain landed when half of it did not.
 */
export async function deliver(
  requests: OutboundRequest[],
  baseUrl: string,
  extraHeaders: Record<string, string> = {},
): Promise<DeliveryResult[]> {
  const results: DeliveryResult[] = []
  for (const req of requests) {
    try {
      const res = await fetch(baseUrl.replace(/\/$/, '') + req.path, {
        method: req.method,
        headers: { ...req.headers, ...extraHeaders },
        body: req.body,
      })
      let text = ''
      try {
        text = (await res.text()).slice(0, 400)
      } catch {
        /* body may be empty */
      }
      results.push({
        request: req,
        ok: res.ok,
        status: res.status,
        responseBody: text,
      })
    } catch (e) {
      // A network-level failure is indistinguishable from a CORS rejection in
      // the browser, so the message is surfaced verbatim rather than guessed at.
      results.push({ request: req, ok: false, error: (e as Error).message })
    }
  }
  return results
}
