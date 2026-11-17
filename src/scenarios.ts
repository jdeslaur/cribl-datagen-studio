/**
 * Hand-authored attack chains.
 *
 * Every (technique, category) pair here was checked against the corpus mapping
 * before being written down, so each step resolves to real parsers rather than
 * to an aspiration. Counts in the comments are the parsers available for that
 * pair at the time of authoring.
 *
 * Offsets are seconds *before* the anchor moment, so the chain reads as a
 * completed attack ending at the instant it was fired.
 *
 * Steps sharing a category deliberately resolve to the same product — two
 * endpoint steps come from one EDR, not two.
 */
import type { Scenario } from './engine/scenario'

export const SCENARIOS: Scenario[] = [
  {
    id: 'credential-phishing',
    name: 'Credential phishing to exfiltration',
    description:
      'A spearphishing link is delivered and clicked, the harvested account is ' +
      'used to sign in and reach internal services over VPN, and data leaves ' +
      'over an unencrypted protocol. The classic end-to-end chain.',
    steps: [
      { technique: 'T1566.002', category: 'email', offsetSec: 5400, label: 'Spearphishing link delivered', roles: ['targetEmail', 'actorEmail'] },
      { technique: 'T1204.001', category: 'web', offsetSec: 4980, label: 'Victim clicks the link', roles: ['actor', 'sourceIp'] },
      { technique: 'T1078', category: 'identity', offsetSec: 3600, label: 'Harvested credentials used to sign in', roles: ['actor', 'sourceIp'] },
      { technique: 'T1021', category: 'vpn', offsetSec: 2400, label: 'Remote access to internal services', roles: ['actor', 'sourceIp'] },
      { technique: 'T1048.003', category: 'dlp', offsetSec: 300, label: 'Data exfiltrated over unencrypted protocol', roles: ['actor', 'file'] },
    ],
  },
  {
    id: 'brute-force-takeover',
    name: 'Brute force to account manipulation',
    description:
      'Repeated authentication failures give way to a successful sign-in, ' +
      'credentials are dumped from the host, and the attacker establishes ' +
      'persistence by manipulating accounts. Identity steps share one IdP.',
    steps: [
      { technique: 'T1110', category: 'identity', offsetSec: 7200, label: 'Brute-force attempts against the account', roles: ['actor', 'sourceIp'] },
      { technique: 'T1078', category: 'vpn', offsetSec: 5400, label: 'Successful sign-in from the same source', roles: ['actor', 'sourceIp'] },
      { technique: 'T1003', category: 'endpoint', offsetSec: 3000, label: 'OS credential dumping on the host', roles: ['actor', 'sourceHost', 'process'] },
      { technique: 'T1098', category: 'identity', offsetSec: 600, label: 'Account manipulated for persistence', roles: ['actor', 'target'] },
    ],
  },
  {
    id: 'ransomware',
    name: 'Ransomware deployment',
    description:
      'A malicious attachment executes a script, which pulls down tooling, ' +
      'beacons out, and encrypts files. Every endpoint step comes from the ' +
      'same EDR, as it would in a real estate.',
    steps: [
      { technique: 'T1566.001', category: 'endpoint', offsetSec: 6000, label: 'Malicious attachment opened', roles: ['actor', 'sourceHost', 'file'] },
      { technique: 'T1059.001', category: 'endpoint', offsetSec: 5700, label: 'PowerShell execution', roles: ['actor', 'sourceHost', 'process'] },
      { technique: 'T1105', category: 'endpoint', offsetSec: 4800, label: 'Additional tooling transferred in', roles: ['sourceHost', 'file'] },
      { technique: 'T1071.001', category: 'network', offsetSec: 3600, label: 'Command-and-control over HTTP', roles: ['sourceHost', 'targetIp'] },
      { technique: 'T1486', category: 'endpoint', offsetSec: 900, label: 'Files encrypted for impact', roles: ['sourceHost', 'file'] },
    ],
  },
  {
    id: 'insider-data-theft',
    name: 'Insider data theft',
    description:
      'A legitimate user enumerates accounts, pulls data out of cloud ' +
      'storage, and moves it to a personal web service — caught by DLP on the ' +
      'way out. No intrusion: the account is genuinely the employee\'s own.',
    steps: [
      { technique: 'T1087', category: 'endpoint', offsetSec: 9000, label: 'Account and share discovery', roles: ['actor', 'sourceHost'] },
      { technique: 'T1530', category: 'cloud', offsetSec: 6600, label: 'Bulk read from cloud storage', roles: ['actor', 'file'] },
      { technique: 'T1567', category: 'web', offsetSec: 3000, label: 'Upload to a personal web service', roles: ['actor', 'sourceIp', 'file'] },
      { technique: 'T1048.003', category: 'dlp', offsetSec: 600, label: 'DLP flags the egress', roles: ['actor', 'file'] },
    ],
  },
  {
    id: 'cloud-account-compromise',
    name: 'Cloud account compromise',
    description:
      'A valid cloud credential is used from an unfamiliar source, IAM is ' +
      'altered to keep access, and storage is read and exfiltrated. Both ' +
      'cloud steps resolve to the same platform.',
    steps: [
      { technique: 'T1078.002', category: 'identity', offsetSec: 8400, label: 'Valid domain account used to authenticate', roles: ['actor', 'sourceIp'] },
      { technique: 'T1098', category: 'cloud', offsetSec: 6000, label: 'IAM permissions altered for persistence', roles: ['actor', 'target'] },
      { technique: 'T1530', category: 'cloud', offsetSec: 3600, label: 'Cloud storage objects read', roles: ['actor', 'file'] },
      { technique: 'T1567', category: 'web', offsetSec: 1200, label: 'Exfiltration over a web service', roles: ['actor', 'sourceIp'] },
    ],
  },
  {
    id: 'lateral-movement',
    name: 'Lateral movement via RDP',
    description:
      'A compromised account is used to reach a second host over RDP, ' +
      'credentials are harvested there, and the attacker proxies onward to ' +
      'blend into normal traffic.',
    steps: [
      { technique: 'T1078.003', category: 'identity', offsetSec: 5400, label: 'Local account used to authenticate', roles: ['actor', 'sourceHost'] },
      { technique: 'T1021.001', category: 'endpoint', offsetSec: 4200, label: 'Remote desktop session to a second host', roles: ['actor', 'sourceHost', 'targetHost'] },
      { technique: 'T1555', category: 'endpoint', offsetSec: 2700, label: 'Credentials read from password stores', roles: ['actor', 'targetHost', 'process'] },
      { technique: 'T1090.003', category: 'network', offsetSec: 600, label: 'Traffic proxied through multiple hops', roles: ['sourceHost', 'targetIp'] },
    ],
  },
]

export function scenarioById(id: string): Scenario | undefined {
  return SCENARIOS.find((s) => s.id === id)
}
