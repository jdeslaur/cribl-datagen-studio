/**
 * Entity pinning and the scenario clock.
 *
 * Standalone samples are deliberately *independent*: every event gets a
 * different user, host and IP, and timestamps walk backward from a fixed base.
 * An attack simulation needs the opposite — one cast of entities and one
 * forward timeline — so both become injectable here.
 *
 * Two problems this has to solve honestly:
 *
 * 1. **An override cannot always be honoured.** `({user}Root)` accepts only
 *    `Root`; pinning `jdoe` there is impossible. The override is offered as a
 *    *preferred candidate* and the existing fullmatch test still gates it, so
 *    correctness is unchanged — but the caller is told which pins actually
 *    landed rather than being left to assume consistency it did not get.
 *
 * 2. **The same human is named differently by every vendor** — `user` here,
 *    `user_email` there, `src_user` elsewhere. So an entity is a *role* mapped
 *    to many field names, not a single key.
 */

/** Roles a scenario can pin, each covering several CIM field names. */
export type EntityRole =
  | 'actor'
  | 'actorEmail'
  | 'target'
  | 'targetEmail'
  | 'sourceHost'
  | 'targetHost'
  | 'sourceIp'
  | 'targetIp'
  | 'domain'
  | 'process'
  | 'file'
  | 'uri'

/**
 * Field names each role claims. Order matters only for documentation; lookup
 * is by field name. A field appearing under two roles would be ambiguous, so
 * the sets are kept disjoint.
 */
export const ROLE_FIELDS: Record<EntityRole, string[]> = {
  actor: ['user', 'username', 'src_user', 'account', 'identity', 'user_fullname'],
  actorEmail: ['user_email', 'src_user_email', 'email', 'email_address', 'sender'],
  target: ['dest_user', 'target_user', 'object'],
  targetEmail: ['dest_user_email', 'recipient', 'recipients'],
  sourceHost: ['src_host', 'host', 'hostname'],
  targetHost: ['dest_host', 'server_host'],
  sourceIp: ['src_ip', 'ip', 'client_ip', 'src_translated_ip', 'nat_ip'],
  targetIp: ['dest_ip', 'server_ip', 'dest_translated_ip'],
  domain: ['domain', 'email_domain', 'src_domain', 'dest_domain', 'web_domain'],
  process: ['process_name', 'process', 'command_line', 'process_command_line'],
  file: ['file_name', 'file_path', 'attachment_name'],
  // The request target. Separate from `file` because an exploit attempt's
  // payload lives in the URI, and web parsers capture it as url/uri rather
  // than as a filename -- so varying `file` left the payloads out of the line
  // entirely, which is the whole signal for T1190.
  uri: ['uri', 'uri_path', 'url', 'full_url', 'uri_query'],
}

const FIELD_TO_ROLE = new Map<string, EntityRole>()
for (const [role, fields] of Object.entries(ROLE_FIELDS) as [EntityRole, string[]][]) {
  for (const f of fields) FIELD_TO_ROLE.set(f, role)
}

export type EntityValues = Partial<Record<EntityRole, string>>

export interface Clock {
  /** Timestamp for this event, as epoch milliseconds. */
  atMs: number
}

export interface EntityContext {
  values: EntityValues
  clock?: Clock
  /**
   * Populated as generation runs: which roles were successfully pinned, and
   * which were requested but rejected by a capture group's own pattern.
   */
  landed: Set<EntityRole>
  rejected: Set<EntityRole>
}

export function createContext(values: EntityValues, clock?: Clock): EntityContext {
  return { values, clock, landed: new Set(), rejected: new Set() }
}

/** The role a capture-group name belongs to, if any. */
export function roleOf(fieldName: string): EntityRole | undefined {
  return FIELD_TO_ROLE.get(fieldName)
}

/**
 * Preferred value for a capture group, or undefined if this group is not
 * pinned. The caller must still verify it against the group's sub-pattern;
 * `recordOutcome` is how the result gets reported back.
 */
export function preferredValue(ctx: EntityContext | undefined, fieldName: string): string | undefined {
  if (!ctx) return undefined
  const role = roleOf(fieldName)
  if (!role) return undefined
  return ctx.values[role]
}

export function recordOutcome(
  ctx: EntityContext | undefined,
  fieldName: string,
  accepted: boolean,
): void {
  if (!ctx) return
  const role = roleOf(fieldName)
  if (!role || ctx.values[role] === undefined) return
  if (accepted) {
    ctx.landed.add(role)
    ctx.rejected.delete(role)
  } else if (!ctx.landed.has(role)) {
    ctx.rejected.add(role)
  }
}

export interface EntityReport {
  /** Pinned, offered to a capture group, and accepted by its pattern. */
  landed: EntityRole[]
  /** Pinned and offered, but the group's own pattern refused the value. */
  rejected: EntityRole[]
  /**
   * Pinned but never offered: no capture group in this parser belongs to the
   * role, so the field it would have constrained is named something this
   * mapping does not claim.
   *
   * This is the case most likely to mislead. An empty `rejected` list reads as
   * success, when in fact the pin may simply never have been consulted -- the
   * Cisco ASA source address is captured as `src_translated_ip`, so pinning
   * `sourceIp` silently had no effect until that alias was added to
   * ROLE_FIELDS. Reported separately so "not applied" never looks like
   * "applied".
   */
  unapplied: EntityRole[]
}

/** What actually happened to each pinned role during generation. */
export function entityReport(ctx: EntityContext): EntityReport {
  const requested = Object.keys(ctx.values).filter(
    (r) => ctx.values[r as EntityRole] !== undefined,
  ) as EntityRole[]
  return {
    landed: requested.filter((r) => ctx.landed.has(r)),
    rejected: requested.filter((r) => !ctx.landed.has(r) && ctx.rejected.has(r)),
    unapplied: requested.filter((r) => !ctx.landed.has(r) && !ctx.rejected.has(r)),
  }
}

/**
 * Pools for roles that vary *within* a step.
 *
 * A swarm is characterised by breadth and concurrency, not by a sequence: many
 * egress addresses hitting many accounts and hosts in a tight window. Holding
 * every entity constant across a burst would produce a replay of one event,
 * which no rate- or cardinality-based detection would treat as a swarm.
 */
const VARY_POOLS: Partial<Record<EntityRole, string[]>> = {
  // Deliberately spread across unrelated /24s: a swarm's egress points do not
  // share a subnet, and "distinct source count" is a primary detection signal.
  sourceIp: [
    '203.0.113.17', '203.0.113.94', '198.51.100.23', '198.51.100.188',
    '192.0.2.44', '192.0.2.201', '203.0.113.231', '198.51.100.7',
    '192.0.2.119', '203.0.113.60', '198.51.100.145', '192.0.2.88',
  ],
  // Low attempts per account across many accounts is what distinguishes
  // spraying from brute force, and it is how lockout thresholds are dodged.
  actor: [
    'a.okafor', 'b.lindqvist', 'c.moreau', 'd.ibrahim', 'e.navarro',
    'f.takahashi', 'g.mbeki', 'h.kowalski', 'i.petrov', 'j.deslauriers',
    'k.oyelaran', 'l.svensson', 'm.chen', 'n.abadi', 'o.ferreira',
    'p.kaur', 'q.ramirez', 'r.nakamura', 's.oduya', 't.novak',
  ],
  targetHost: [
    'srv-web-01', 'srv-web-02', 'srv-api-01', 'srv-api-02', 'srv-files-01',
    'srv-db-01', 'srv-vpn-01', 'srv-mail-01', 'srv-print-01', 'srv-dc-01',
  ],
  targetIp: [
    '10.9.33.8', '10.9.33.9', '10.9.33.21', '10.9.41.4', '10.9.41.17',
    '10.9.50.2', '10.9.50.33', '10.9.60.11', '10.9.60.12', '10.9.70.5',
  ],
  file: [
    'passwd', 'shadow', 'config.php', '.env', 'id_rsa',
    'web.config', 'credentials.json', 'backup.sql',
  ],
  // Probe paths a swarm sprays at a public-facing app: traversal, secret
  // files, exposed admin and framework endpoints. Distinct payloads in rapid
  // succession from many sources is the detection signal for T1190.
  uri: [
    '/.env',
    '/../../../../etc/passwd',
    '/.git/config',
    '/actuator/env',
    '/admin/config.php',
    '/wp-login.php',
    '/phpmyadmin/index.php',
    '/api/v1/users?id=1%20OR%201=1',
    '/cgi-bin/test.cgi',
    '/.aws/credentials',
    '/server-status',
    '/api/v2/export?path=../../secrets',
  ],
  process: [
    'python3', 'curl', 'httpx', 'nmap', 'sqlmap', 'ffuf', 'nuclei', 'node',
  ],
}

/**
 * The k-th value for a role that varies within a burst, or undefined if the
 * role has no pool (in which case the pinned value is reused unchanged).
 */
export function variedValue(role: EntityRole, k: number): string | undefined {
  const pool = VARY_POOLS[role]
  if (!pool || !pool.length) return undefined
  return pool[k % pool.length]
}

/** How many distinct values a varying role can take before repeating. */
export function poolSize(role: EntityRole): number {
  return VARY_POOLS[role]?.length ?? 0
}

/** A plausible cast of entities for a scenario run. */
export function defaultEntities(seed = 0): EntityValues {
  const actors = ['jdeslauriers', 'mchen', 'a.okafor', 't.novak']
  const hosts = ['wkstn-4417', 'wkstn-2290', 'lt-0881']
  const a = actors[seed % actors.length]
  const h = hosts[seed % hosts.length]
  return {
    actor: a,
    actorEmail: `${a}@corp.example.com`,
    sourceHost: `${h}.corp.example.com`,
    targetHost: 'srv-files-01.corp.example.com',
    sourceIp: '203.0.113.47',
    targetIp: '10.9.33.8',
    domain: 'corp.example.com',
    process: 'powershell.exe',
    file: 'q3-forecast.xlsx',
  }
}

/**
 * A scenario is injected at a point in time while the baseline datagen keeps
 * running, so its events must be anchored to the moment of firing. Events
 * dated from a fixed base would land in the past relative to the live stream
 * and never correlate.
 *
 * `offsetsSec` are measured backward from `anchorMs`: a 4-step chain with
 * offsets [3060, 2280, 1020, 0] arrives as a complete chain spanning the
 * previous 51 minutes, which is what makes it immediately testable.
 */
export function scenarioClocks(anchorMs: number, offsetsSec: number[]): Clock[] {
  return offsetsSec.map((o) => ({ atMs: anchorMs - o * 1000 }))
}
