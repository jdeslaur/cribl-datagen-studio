/**
 * The shared credential roster.
 *
 * This is the contract between the baseline and the attack scenarios, and the
 * reason both live in one workspace. A UEBA detection does not fire on an
 * event; it fires on an event that is anomalous *relative to a profile the
 * model has learned*. If an attack chain uses an identity the baseline never
 * established, every detection reduces to "first time seen" — trivially true,
 * and evidence of nothing.
 *
 * An app's KV store is app-scoped and cross-app access is rejected, so this
 * cannot be shared at runtime between two installed apps. It is shared as
 * code, compiled into both bundles. That means:
 *
 *   - Treat it as append-mostly. Changing an existing identity's habitual
 *     hosts, subnet, or hours invalidates any baseline already generated and
 *     any detection tuned against it.
 *   - Never randomize these values at load time. The whole point is that a
 *     given identity looks the same in every run, in both apps. Variation
 *     belongs in `baseline.ts`, around a fixed profile — not in the profile.
 *
 * The attributes are chosen to be the ones UEBA products actually profile:
 * who, from where, on what, at what hours, how much. A field no detection
 * would ever baseline on is noise here.
 */

/** A habitual behavioural profile for one credential. */
export interface Identity {
  /** Login name. Stable, and the join key across every event. */
  user: string
  email: string
  displayName: string
  department: string
  /**
   * Elevated privilege. Not a behavioural attribute — it is what makes a
   * given anomaly *interesting*, so scenarios can target these deliberately.
   */
  privileged: boolean
  /**
   * Offset from UTC in hours. A plain number rather than an IANA zone to stay
   * dependency-free; DST is not modelled, which is fine for synthetic data
   * but means a window spanning a DST boundary will not shift.
   */
  utcOffsetHours: number
  /** Local hour the working day starts, fractional allowed (9.5 = 09:30). */
  workStartHour: number
  /** Local hour it ends. */
  workEndHour: number
  /** Works weekends. A minority — see WEEKEND_FRACTION note in baseline.ts. */
  weekendWorker: boolean
  /**
   * Habitual hosts, most-used first. Sampled with Zipf weights, so the first
   * is "their machine" and later ones are occasional-but-normal.
   */
  hosts: string[]
  /** Habitual source subnet, a /24 prefix without the final octet. */
  subnet: string
  /** Applications habitually touched, most-used first. */
  apps: string[]
  /**
   * Relative event volume; 1.0 is typical. Deliberately long-tailed across
   * the roster — a handful of service-adjacent accounts generate far more
   * than a typical user, which is realistic and gives a detection something
   * to normalize against.
   */
  volume: number
}

/** Email domain for the synthetic organisation. Neutral by design. */
export const DOMAIN = 'corp.example.com'

/**
 * Compact source table. Expanded into `Identity` below so the common fields
 * (email, display name) cannot drift from the login name.
 *
 * Shape: [user, First Last, department, privileged, utcOffset, start, end,
 *         weekendWorker, hosts, subnet, apps, volume]
 */
type Raw = [
  string,
  string,
  string,
  boolean,
  number,
  number,
  number,
  boolean,
  string[],
  string,
  string[],
  number,
]

const RAW: Raw[] = [
  // --- Engineering: later starts, broad app surface, a couple of heavy users
  ['jdoe', 'Jamie Doe', 'engineering', false, -8, 9.5, 18.5, false, ['wkstn-4417', 'bld-ci-02'], '10.12.4', ['github', 'jira', 'okta', 'aws-console'], 1.8],
  ['rpatel', 'Riya Patel', 'engineering', false, -8, 10, 19, false, ['wkstn-4482'], '10.12.4', ['github', 'jira', 'okta'], 1.4],
  ['tmorrow', 'Tay Morrow', 'engineering', true, -5, 9, 18, true, ['wkstn-3310', 'bld-ci-02', 'jump-prod-01'], '10.12.7', ['github', 'aws-console', 'okta', 'vault'], 4.2],
  ['lnovak', 'Lee Novak', 'engineering', false, 1, 9, 17.5, false, ['wkstn-2201'], '10.30.2', ['github', 'jira', 'okta'], 1.1],
  ['skaur', 'Simran Kaur', 'engineering', false, 5.5, 10, 19, false, ['wkstn-9014'], '10.44.1', ['github', 'jira', 'okta', 'confluence'], 1.3],

  // --- IT operations and security: odd hours, privileged, high volume
  ['mchen', 'Morgan Chen', 'it-ops', true, -5, 8, 17, true, ['jump-prod-01', 'wkstn-3344', 'bastion-01'], '10.12.7', ['okta', 'vault', 'aws-console', 'servicenow'], 5.6],
  ['dokafor', 'Dayo Okafor', 'it-ops', true, 0, 8.5, 17.5, false, ['wkstn-2278', 'bastion-01'], '10.30.9', ['okta', 'servicenow', 'vault'], 3.1],
  ['afrost', 'Ari Frost', 'security', true, -8, 8, 17, true, ['wkstn-4490', 'soc-term-03', 'bastion-01'], '10.12.9', ['okta', 'splunk', 'crowdstrike', 'vault'], 4.8],
  ['bnakamura', 'Bo Nakamura', 'security', false, 9, 9, 18, false, ['soc-term-07'], '10.58.3', ['splunk', 'crowdstrike', 'okta'], 2.6],

  // --- Finance: strict hours, narrow app surface, low volume
  ['pgarcia', 'Pilar Garcia', 'finance', false, -5, 8.5, 16.5, false, ['wkstn-1120'], '10.20.3', ['netsuite', 'okta', 'excel-online'], 0.8],
  ['hschmidt', 'Hal Schmidt', 'finance', false, 1, 8, 16.5, false, ['wkstn-2240'], '10.30.4', ['netsuite', 'okta'], 0.7],
  ['nadeyemi', 'Nia Adeyemi', 'finance', true, -5, 8.5, 17, false, ['wkstn-1133'], '10.20.3', ['netsuite', 'okta', 'coupa'], 1.2],

  // --- Sales: mobile, wider subnet spread, bursty
  ['ckowalski', 'Casey Kowalski', 'sales', false, -5, 8, 19, false, ['lt-7781'], '10.90.12', ['salesforce', 'okta', 'gong'], 1.6],
  ['mduarte', 'Mel Duarte', 'sales', false, -3, 8.5, 19.5, false, ['lt-7802'], '10.90.14', ['salesforce', 'okta', 'gong'], 1.5],
  ['aokonkwo', 'Ada Okonkwo', 'sales', false, 1, 8.5, 18.5, false, ['lt-7744'], '10.91.2', ['salesforce', 'okta'], 1.2],
  ['jriley', 'Jo Riley', 'sales', false, -8, 9, 18, false, ['lt-7790'], '10.90.18', ['salesforce', 'okta', 'gong'], 1.4],

  // --- HR and legal: low volume, sensitive apps
  ['tbergstrom', 'Tam Bergstrom', 'hr', false, -5, 9, 17, false, ['wkstn-1150'], '10.20.6', ['workday', 'okta'], 0.6],
  ['yhaddad', 'Yara Haddad', 'hr', true, -5, 9, 17, false, ['wkstn-1158'], '10.20.6', ['workday', 'okta', 'greenhouse'], 0.9],
  ['rlindqvist', 'Robin Lindqvist', 'legal', false, 1, 9, 17.5, false, ['wkstn-2260'], '10.30.7', ['ironclad', 'okta'], 0.5],

  // --- Executives: short bursts, odd hours, high-value targets
  ['kasante', 'Kofi Asante', 'exec', true, -5, 7.5, 20, true, ['lt-1001', 'wkstn-1101'], '10.20.1', ['okta', 'workday', 'netsuite', 'salesforce'], 1.1],
  ['mdupont', 'Marie Dupont', 'exec', true, 1, 8, 19.5, false, ['lt-1004'], '10.30.1', ['okta', 'netsuite', 'salesforce'], 0.9],

  // --- Support and data: shift-adjacent hours
  ['ereyes', 'Eli Reyes', 'support', false, -5, 13, 22, true, ['wkstn-1180'], '10.22.5', ['zendesk', 'okta', 'jira'], 2.2],
  ['wzhang', 'Wen Zhang', 'support', false, 9, 9, 18, true, ['wkstn-9922'], '10.58.8', ['zendesk', 'okta'], 2.0],
  ['fosei', 'Fiifi Osei', 'data', false, 0, 9.5, 18, false, ['wkstn-2290', 'bld-ci-02'], '10.30.11', ['snowflake', 'okta', 'tableau'], 2.4],
]

/** The roster, in a fixed order. */
export const ROSTER: readonly Identity[] = RAW.map(
  ([
    user,
    displayName,
    department,
    privileged,
    utcOffsetHours,
    workStartHour,
    workEndHour,
    weekendWorker,
    hosts,
    subnet,
    apps,
    volume,
  ]) => ({
    user,
    email: `${user}@${DOMAIN}`,
    displayName,
    department,
    privileged,
    utcOffsetHours,
    workStartHour,
    workEndHour,
    weekendWorker,
    // Fully qualify, matching how these appear in real host fields.
    hosts: hosts.map((h) => `${h}.${DOMAIN}`),
    subnet,
    apps,
    volume,
  }),
)

/** Look up one identity by login name. */
export function identity(user: string): Identity | undefined {
  return ROSTER.find((i) => i.user === user)
}

/** Every login name, in roster order. */
export function rosterUsers(): string[] {
  return ROSTER.map((i) => i.user)
}

/** The privileged accounts — the ones worth targeting in a scenario. */
export function privileged(): Identity[] {
  return ROSTER.filter((i) => i.privileged)
}

/**
 * Every host that appears in the roster. Useful for the inverse question an
 * attack chain needs: pick a host that is plausible for the organisation but
 * NOT habitual for the compromised identity.
 */
export function knownHosts(): string[] {
  return [...new Set(ROSTER.flatMap((i) => i.hosts))]
}

/**
 * A host that exists in the organisation but is not one of `id`'s habitual
 * hosts — a lateral-movement target that is anomalous for this identity
 * without being invented out of nowhere.
 */
export function unfamiliarHosts(id: Identity): string[] {
  const own = new Set(id.hosts)
  return knownHosts().filter((h) => !own.has(h))
}
