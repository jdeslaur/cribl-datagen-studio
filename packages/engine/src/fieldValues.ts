/**
 * Semantic value candidates for normalized (CIM) field names.
 *
 * Each name maps to an ordered list. The synthesizer keeps the first candidate
 * that fully matches the capture group's own sub-pattern, so a narrow group
 * like ({user}Root) still gets a legal value while a broad group like
 * ({user}[^"]{1,2000}) gets a realistic one.
 *
 * `variant` rotates the list so successive samples differ. Time-like fields
 * instead get the same format ordering at a shifted instant, because the regex
 * pins the format while the instant is free.
 */

const BASE_TIME = Date.UTC(2026, 9, 27, 14, 32, 10)

const pad = (n: number, w = 2) => String(n).padStart(w, '0')
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * Renderings of one instant in every format seen in the corpus.
 *
 * `atMs` anchors the instant explicitly, which is what scenario events need:
 * they are injected while the baseline datagen is already running, so they
 * must carry times near the moment of firing rather than a fixed base. With
 * no anchor the instant walks backward from the base as `variant` increases,
 * which is what keeps standalone samples distinct from one another.
 */
export function timestamps(variant = 0, atMs?: number): string[] {
  const t = new Date(atMs ?? BASE_TIME - (variant * 137 + variant * variant * 11) * 1000)
  const Y = t.getUTCFullYear()
  const M = pad(t.getUTCMonth() + 1)
  const D = pad(t.getUTCDate())
  const h = pad(t.getUTCHours())
  const m = pad(t.getUTCMinutes())
  const s = pad(t.getUTCSeconds())
  const epoch = Math.floor(t.getTime() / 1000)
  const h12 = t.getUTCHours() % 12 || 12
  const ampm = t.getUTCHours() < 12 ? 'AM' : 'PM'
  const mon = MONTHS[t.getUTCMonth()]
  return [
    `${Y}-${M}-${D}T${h}:${m}:${s}Z`,
    `${Y}-${M}-${D}T${h}:${m}:${s}.123Z`,
    `${Y}-${M}-${D}T${h}:${m}:${s}.123456Z`,
    `${Y}-${M}-${D}T${h}:${m}:${s}+00:00`,
    `${Y}-${M}-${D}T${h}:${m}:${s}`,
    `${Y}-${M}-${D} ${h}:${m}:${s}.123`,
    `${Y}-${M}-${D} ${h}:${m}:${s}`,
    `${Y}/${M}/${D} ${h}:${m}:${s}`,
    `${M}/${D}/${Y} ${h}:${m}:${s}`,
    `${M}/${D}/${Y} ${pad(h12)}:${m}:${s} ${ampm}`,
    `${D}/${mon}/${Y}:${h}:${m}:${s} +0000`,
    `${mon} ${D} ${h}:${m}:${s} ${Y}`,
    `${mon} ${D} ${h}:${m}:${s}`,
    `${D} ${mon} ${Y} ${h}:${m}:${s}`,
    `${Y}${M}${D}${h}${m}${s}`,
    `${epoch}123`,
    String(epoch),
    `${h}:${m}:${s}`,
  ]
}

const HOSTS = [
  'wkstn-4417.corp.example.com',
  'wkstn-2290.corp.example.com',
  'srv-app-02.corp.example.com',
  'wkstn-4417',
  'collector-01',
  'SRV-APP-02',
]
const USERS = ['jdeslauriers', 'mchen', 'svc_backup', 'a.okafor', 'Administrator', 'Root', 'SYSTEM', 't.novak']
const EMAILS = [
  'jdeslauriers@corp.example.com',
  'mchen@corp.example.com',
  'ap@corp.example.com',
  'a.okafor@corp.example.com',
]
const IPS_SRC = ['10.4.17.22', '192.168.14.50', '203.0.113.47', '10.4.19.88', '172.16.8.31']
const IPS_DST = ['10.9.33.8', '198.51.100.22', '172.16.4.19', '10.9.41.200', '203.0.113.9']

/** Sentinel: these entries are rendered from `timestamps(variant)`. */
const TIME = '\u0000TIME'

const VALUES: Record<string, string[]> = {
  time: [TIME], start_time: [TIME], end_time: [TIME], event_time: [TIME],
  received_time: [TIME], logon_time: [TIME], creation_time: [TIME], timestamp: [TIME],
  time_taken: ['124', '1500', '3'], duration: ['124', '1500', '3'],

  user: USERS, username: USERS, src_user: USERS, dest_user: USERS,
  account: USERS, identity: USERS,
  user_email: EMAILS, src_user_email: EMAILS, dest_user_email: EMAILS,
  email: EMAILS, email_address: EMAILS, recipient: EMAILS,
  recipients: ['jdeslauriers@corp.example.com,ap@corp.example.com', ...EMAILS],
  sender: ['billing@acme-vendor.example.com', ...EMAILS],
  user_fullname: ['Jordan Deslauriers', 'Mei Chen'],
  user_lastname: ['Deslauriers'], user_firstname: ['Jordan'],
  user_sid: ['S-1-5-21-3623811015-3361044348-30300820-1013'],
  user_type: ['IAMUser', 'User', 'user', 'Employee', 'employee'],
  user_agent: [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
    'aws-cli/2.17.4 Python/3.11.9',
    'curl/8.7.1',
  ],
  user_arn: ['arn:aws:iam::123456789012:user/jdeslauriers'],
  assumed_role_arn: ['arn:aws:sts::123456789012:assumed-role/AdminRole/jdeslauriers'],
  role_arn: ['arn:aws:iam::123456789012:role/AdminRole'],
  role: ['AdminRole', 'ReadOnly'],
  principal_id: ['AIDAJ4V2EXAMPLEPRINCIPAL'],
  aws_account: ['123456789012'],
  logon_id: ['0x3e7', '0x1a2b3c'], logon_type: ['3', '10', '2'],
  group_name: ['Domain Admins', 'finance-ro'], group: ['Domain Admins', 'finance-ro'],
  domain: ['corp.example.com', 'CORP', 'example.com'],
  email_domain: ['corp.example.com', 'example.com'],
  src_domain: ['corp.example.com', 'CORP'], dest_domain: ['corp.example.com', 'CORP'],

  host: HOSTS, hostname: HOSTS,
  src_host: ['wkstn-4417.corp.example.com', 'wkstn-4417'],
  dest_host: ['srv-app-02.corp.example.com', 'srv-app-02'],
  src_ip: IPS_SRC, dest_ip: IPS_DST, ip: IPS_SRC,
  client_ip: IPS_SRC, server_ip: IPS_DST, nat_ip: ['198.51.100.7'],
  src_port: ['52814', '49201', '443'], dest_port: ['443', '445', '3389', '8443'],
  port: ['443', '8443'],
  protocol: ['tcp', 'TCP', 'udp', 'HTTPS', '6'],
  src_mac: ['00:1b:44:11:3a:b7'], dest_mac: ['00:1b:44:11:3a:c9'], mac: ['00:1b:44:11:3a:b7'],
  bytes: ['4096', '1048576', '512'], bytes_in: ['4096', '512'], bytes_out: ['8192', '1024'],
  packets: ['12', '480'],
  url: ['https://portal.example.com/threats/8f2c1d4a', 'http://example.com/a'],
  full_url: ['https://portal.example.com/threats/8f2c1d4a'],
  uri: ['/api/v1/threats/8f2c1d4a', '/index.html'],
  uri_path: ['/api/v1/threats', '/index.html'], uri_query: ['id=8f2c1d4a&page=1'],
  web_domain: ['portal.example.com'], referrer: ['https://portal.example.com/login'],
  http_method: ['GET', 'POST'], http_response_code: ['200', '403', '404', '500'],
  method: ['GET', 'POST'],
  region: ['us-east-1', 'us-west-2'], zone: ['us-east-1a'],
  vpc: ['vpce-0a1b2c3d4e5f67890'],
  interface: ['eth0', 'GigabitEthernet0/1'], vlan: ['42'],

  file_name: ['q3-forecast.xlsx', 'payload.dll', 'report.pdf'],
  file_path: ['C:\\Users\\jdeslauriers\\Documents\\q3-forecast.xlsx', '/var/log/syslog'],
  file_ext: ['xlsx', 'dll', 'pdf', 'exe'],
  file_parent: ['Documents', 'C:\\Users\\jdeslauriers\\Documents'],
  file_size: ['204800', '1048576'],
  directory: ['C:\\Users\\jdeslauriers\\Documents', '/var/log'],
  share_name: ['\\\\srv-app-02\\finance', 'finance'],
  process_name: ['powershell.exe', 'sshd', 'chrome.exe'],
  process: ['powershell.exe', 'sshd'],
  process_id: ['4812', '1337'], pid: ['4812', '1337'],
  parent_process_name: ['explorer.exe', 'systemd'], parent_process: ['explorer.exe', 'systemd'],
  command_line: ['powershell.exe -NoProfile -EncodedCommand SQBFAFgA'],
  process_command_line: ['powershell.exe -NoProfile -EncodedCommand SQBFAFgA'],
  service_name: ['Spooler', 'sshd'], service: ['signin.amazonaws.com', 'sshd'],
  md5: ['9e107d9d372bb6826bd81d3542a419d6'],
  sha1: ['2fd4e1c67a2d28fced849ee1bb76e7391b93eb12'],
  sha256: ['e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
  hash: ['9e107d9d372bb6826bd81d3542a419d6'],
  registry_key: ['HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run'],
  registry_value: ['Updater'],

  activity: ['file-write', 'logon', 'email-send'],
  action: ['allow', 'block', 'Permitted', 'blocked', 'create', 'delete'],
  operation: ['CreateLoginProfile', 'AssumeRole', 'GetObject'],
  event_name: ['Spam', 'Phishing', 'User Login', 'file-write'],
  event_code: ['4624', '8f2c1d4a-6b19-4e7f-9a30-cc81e5b7d412', '1102'],
  event_type: ['AwsApiCall', 'security-alert', 'authentication'],
  log_type: ['AwsApiCall', 'syslog'],
  outcome: ['true', 'success', 'Success', 'SUCCESS', 'false', 'failure', 'allowed'],
  result: ['success', 'Success', 'failure'],
  result_code: ['0', 'AccessDenied', '200'],
  failure_reason: ['AccessDenied', 'Invalid credentials', '0xC000006D'],
  status: ['success', '200', 'active'],
  severity: ['high', 'High', '5', 'medium'],
  alert_severity: ['high', 'High', '5', 'critical'],
  alert_name: ['Suspicious Sign-in', 'Spam', 'Data Exfiltration Attempt'],
  alert_type: ['Spam', 'Phishing', 'Malware', 'dlp'],
  alert_id: ['8f2c1d4a-6b19-4e7f-9a30-cc81e5b7d412', 'ALERT-4471'],
  threat_id: ['8f2c1d4a-6b19-4e7f-9a30-cc81e5b7d412'],
  threat_name: ['Emotet', 'Spam'],
  rule_name: ['Block Financial Data Egress', 'DLP-Finance-01'],
  policy_name: ['Finance DLP Policy'],
  category: ['dlp', 'Malware', 'Suspicious Activity'],
  sub_category: ['email', 'endpoint'],
  object: ['q3-forecast.xlsx', 'finance-reports', 'CN=Jordan,OU=Users,DC=corp,DC=example,DC=com'],
  object_type: ['file', 'user', 'bucket'],
  app: ['Microsoft Exchange', 'Salesforce', 'AWS CloudTrail'],
  application: ['Microsoft Exchange', 'Salesforce'],
  subject: ['Invoice #4471 is overdue', 'Q3 forecast for review'],
  message_id: ['CAHk9x2mQ7vR@mail.acme-vendor.example.com'],
  additional_info: ['https://portal.example.com/threats/8f2c1d4a-6b19-4e7f-9a30-cc81e5b7d412'],
  message: ['Operation completed successfully'],
  description: ['User signed in from a new location'],
  reason: ['Policy violation'],
  mfa: ['true', 'false'], readonly: ['true', 'false'],
  vendor: ['Acme Security', 'Amazon'], product: ['Acme Platform', 'AWS CloudTrail'],
  device_type: ['workstation', 'firewall'], os: ['Windows 10', 'Ubuntu 22.04'],
  country: ['US', 'United States'], city: ['Boston'], state: ['MA'],
  dlp_rule: ['Block Financial Data Egress'], attachment_name: ['q3-forecast.xlsx'],
  query: ['SELECT * FROM customers'], query_type: ['A', 'AAAA'],
  dns_query: ['portal.example.com'],
  session_id: ['sess-8f2c1d4a6b19'],
  request_id: ['8f2c1d4a-6b19-4e7f-9a30-cc81e5b7d412'],
  tenant: ['corp'], org: ['corp'],
  instance_id: ['i-0a1b2c3d4e5f67890'],
  resource: ['arn:aws:s3:::finance-reports'], bucket: ['finance-reports'],
  key: ['q3/forecast.xlsx'], version: ['1.08', '2.0'],
  count: ['1', '7'], percent: ['93'], id: ['4551438129', '8f2c1d4a'],
}

const GENERIC = ['value', 'unknown', '0', '1', 'true', 'none', '-']

const SUFFIX_RULES: [string, string[]][] = [
  ['email', EMAILS],
  ['_ip', IPS_SRC],
  ['ip_', IPS_SRC],
  ['host', HOSTS],
  ['user', USERS],
  ['port', ['443', '52814']],
  ['file', ['q3-forecast.xlsx']],
  ['path', ['/var/log/syslog']],
  ['name', ['example-name']],
  ['url', ['https://portal.example.com/a']],
  ['domain', ['corp.example.com']],
  ['bytes', ['4096']],
  ['size', ['4096']],
  ['count', ['7']],
  ['code', ['0', '200']],
  ['id', ['8f2c1d4a-6b19-4e7f-9a30-cc81e5b7d412', '4551438129']],
  ['hash', ['9e107d9d372bb6826bd81d3542a419d6']],
  ['mac', ['00:1b:44:11:3a:b7']],
  ['guid', ['8f2c1d4a-6b19-4e7f-9a30-cc81e5b7d412']],
]

const TIME_NAMES = ['time', 'date', 'timestamp']

function rotate<T>(values: readonly T[], by: number): T[] {
  if (!values.length || !by) return [...values]
  const k = ((by % values.length) + values.length) % values.length
  return [...values.slice(k), ...values.slice(0, k)]
}

export function candidates(fieldName: string, variant = 0, atMs?: number): string[] {
  const n = fieldName.toLowerCase()
  // Exact entries first: `time_taken` and `duration` contain "time" but hold
  // elapsed milliseconds, not an instant.
  const exact = VALUES[fieldName]
  if (exact) {
    if (exact.length === 1 && exact[0] === TIME) return [...timestamps(variant, atMs), ...GENERIC]
    return [...rotate(exact, variant), ...GENERIC]
  }
  if (TIME_NAMES.some((t) => n.includes(t))) return [...timestamps(variant, atMs), ...GENERIC]
  for (const [key, vals] of SUFFIX_RULES) {
    if (n.includes(key)) return [...rotate(vals, variant), ...GENERIC]
  }
  return [...GENERIC]
}

/** True when the dictionary has a typed entry for this name (for provenance). */
export function isKnownField(fieldName: string): boolean {
  return Object.prototype.hasOwnProperty.call(VALUES, fieldName)
}
