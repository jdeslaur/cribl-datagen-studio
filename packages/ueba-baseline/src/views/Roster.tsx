/**
 * The shared identity roster, as the generator sees it.
 *
 * This is a read-only view on purpose. The roster is **engine code**
 * (`@cribl-datagen/engine/roster`), not app data, because an app's KV store is
 * app-scoped and cross-app access is rejected — so the only way this app and
 * Datagen Studio can agree on who the identities are is to compile the same
 * file into both bundles. Editing it here would fork that agreement at runtime
 * and quietly break the premise: if an attack scenario draws an identity the
 * baseline never established, every detection fires "first time seen" and
 * demonstrates nothing about behavioural analytics.
 */
import { Alert, Card, Table, Tag, Text, defineColumns } from '@capra/core'
import { DOMAIN, ROSTER, knownHosts } from '@cribl-datagen/engine/roster'

interface Row {
  [key: string]: unknown
  id: string
  user: string
  name: string
  department: string
  privileged: string
  hours: string
  hosts: string
  subnet: string
  apps: string
  volume: string
}

const columns = defineColumns<Row>([
  { id: 'user', label: 'User' },
  { id: 'name', label: 'Name' },
  { id: 'department', label: 'Department' },
  { id: 'privileged', label: 'Privileged' },
  { id: 'hours', label: 'Working hours (local)' },
  { id: 'hosts', label: 'Habitual hosts' },
  { id: 'subnet', label: 'Subnet' },
  { id: 'apps', label: 'Applications' },
  { id: 'volume', label: 'Volume' },
])

/** `9.5` → `09:30`. The roster stores fractional hours, not wall-clock text. */
function hhmm(hour: number): string {
  const h = Math.floor(hour)
  const m = Math.round((hour - h) * 60)
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

function offset(hours: number): string {
  const sign = hours < 0 ? '-' : '+'
  const abs = Math.abs(hours)
  const h = Math.floor(abs)
  const m = Math.round((abs - h) * 60)
  return `UTC${sign}${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

const rows: Row[] = ROSTER.map((id) => ({
  id: id.user,
  user: id.user,
  name: id.displayName,
  department: id.department,
  privileged: id.privileged ? 'yes' : '—',
  hours: `${hhmm(id.workStartHour)}–${hhmm(id.workEndHour)} ${offset(id.utcOffsetHours)}${
    id.weekendWorker ? ' · weekends' : ''
  }`,
  hosts: id.hosts.join(', '),
  subnet: `${id.subnet}.0/24`,
  apps: id.apps.join(', '),
  volume: `${id.volume.toFixed(1)}×`,
}))

const nPrivileged = ROSTER.filter((i) => i.privileged).length
const nWeekend = ROSTER.filter((i) => i.weekendWorker).length
const zones = new Set(ROSTER.map((i) => i.utcOffsetHours)).size

export default function Roster() {
  return (
    <div className="config-grid">
      <div className="col-full">
        <Alert appearance="info" title="Shared with Datagen Studio, as code">
          These {ROSTER.length} identities are compiled into both this app and Datagen Studio from
          one file in the shared engine. That is deliberate: app KV stores are app-scoped and
          cross-app reads are rejected, so code is the only place two apps can agree on a roster.
          The roster is append-mostly — removing or reordering an identity does not change anyone
          else&apos;s generated behaviour, because each one is seeded independently from{' '}
          <code>seed:user</code>.
        </Alert>
      </div>

      <div className="col-full">
        <Card>
          <Card.Header>
            <Card.Title>Roster</Card.Title>
            <Card.Description>
              {ROSTER.length} identities · {nPrivileged} privileged · {knownHosts().length} distinct
              hosts · {zones} time zones · {nWeekend} weekend workers · all email at{' '}
              <code>@{DOMAIN}</code>
            </Card.Description>
          </Card.Header>
          <Card.Content>
            <Table
              aria-label="Identity roster"
              columns={columns}
              visibleColumns={[
                'user',
                'name',
                'department',
                'privileged',
                'hours',
                'hosts',
                'subnet',
                'apps',
                'volume',
              ]}
              items={rows}
              density="compact"
            />
          </Card.Content>
        </Card>
      </div>

      <div className="col-half">
        <Card>
          <Card.Header>
            <Card.Title>What each attribute is for</Card.Title>
            <Card.Description>
              Every field here is one a UEBA product actually profiles. A field no detection would
              baseline on would only be noise.
            </Card.Description>
          </Card.Header>
          <Card.Content>
            <div className="block">
              <Text FORCE__className="text-block">
                <strong>Working hours and time zone</strong> drive a smooth diurnal curve with a
                lunch dip, not a step function — a hard on/off at 09:00 is itself a tell.
              </Text>
              <Text FORCE__className="text-block">
                <strong>Hosts</strong> are listed most-used first and sampled with Zipf weights, so
                the first is &ldquo;their machine&rdquo; and the rest are occasional but normal. A
                host&apos;s address is a property of the host, not of whoever is logged in, so
                shared hosts keep one address across every identity that uses them.
              </Text>
              <Text FORCE__className="text-block">
                <strong>Volume</strong> is long-tailed across the roster on purpose. A handful of
                service-adjacent accounts generate far more than a typical user, which gives a
                detection something to normalize against instead of a flat population.
              </Text>
              <Text FORCE__className="text-block">
                <strong>Privileged</strong> is not behavioural. It is what makes a given anomaly
                interesting, so a scenario can target these accounts deliberately.
              </Text>
            </div>
          </Card.Content>
        </Card>
      </div>

      <div className="col-half">
        <Card>
          <Card.Header>
            <Card.Title>Privileged accounts</Card.Title>
            <Card.Description>
              The accounts worth building a detection around. {nPrivileged} of {ROSTER.length}.
            </Card.Description>
          </Card.Header>
          <Card.Content>
            <div className="block">
              {ROSTER.filter((i) => i.privileged).map((i) => (
                <Text key={i.user} FORCE__className="text-block">
                  <Tag color="warning" size="sm">
                    {i.user}
                  </Tag>{' '}
                  <Text variant="body-xs-normal" color="secondary">
                    {i.displayName} · {i.department} · {i.hosts[0]}
                  </Text>
                </Text>
              ))}
            </div>
          </Card.Content>
        </Card>
      </div>
    </div>
  )
}
