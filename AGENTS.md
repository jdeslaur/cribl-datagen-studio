<!-- @cribl/apps:managed:begin -->
# Cribl App Platform Developer Guide

## Versioning

`npm run package` increments your app version before creating the archive. By default, it increments the patch version, for example `1.0.0` to `1.0.1`.

Use these flags to choose a different version bump:

- `npm run package -- --minor` increments the minor version and resets patch to `0`.
- `npm run package -- --major` increments the major version and resets minor and patch to `0`.
- `npm run package -- --version X.Y.Z` sets the exact version.

## Author

The `author` field in `package.json` is shown as the app's publisher in the Cribl Marketplace. An app created without an author starts with `"author": ""`. If `author` is empty or missing, fill it in before the app is deployed:

- You can try running `git config user.name` and `git config user.email`, then set `author` to `Name <email>`, for example `"author": "Jane Doe <jane@example.com>"`.
- If they return nothing, ask the developer for their name and email.

## Logo

Your app can ship a custom logo, which Cribl shows in place of the default App icon. The logo is optional: an app without one shows the default App icon.

- Add the logo as `logo.png` at the project root, not in `public/` or `config/`. `npm run package` packs it where the platform reads it from.
- It must be a PNG of at most 2 MiB (2,097,152 bytes) and at most 350 × 350 pixels.
- `npm run package` checks the logo against these limits and fails with an error naming the problem. Live preview runs the same check.
- To change or remove the logo, replace or delete `logo.png` and ship a new version. Upgrading to a version without `logo.png` restores the default App icon.

## Global Variables

The following are set on `window` automatically when your app runs inside Cribl. They are read-only and always present — do **NOT** define, assign, or polyfill them in your app code, Vite config, or environment files.

| Variable | Example | Description |
|---|---|---|
| `CRIBL_API_URL` | `https://localhost:9000/api/v1` | Base URL for all Cribl API calls |
| `CRIBL_BASE_PATH` | `/app-ui/my-app` | The base path your app is mounted at |

## How to Get User Info

Your app can read basic identity and profile info for the currently signed-in Cribl user via `window.getCriblUser()`. It returns a Promise that resolves to:

| Field | Type | Always present? |
|---|---|---|
| `id` | `string` | yes |
| `username` | `string` | yes |
| `email` | `string` | no |
| `firstName` | `string` | no |
| `lastName` | `string` | no |
| `initials` | `string` | no |

Example:

```js
const user = await window.getCriblUser();
console.log(`Hello, ${user.firstName ?? user.username}!`);
```

The result is memoized — subsequent calls return the same resolved Promise. `getCriblUser` is read-only; do not redefine it.

## How API Calls Work (Fetch Proxy)

Your app runs inside a sandboxed iframe. The platform **automatically intercepts all `fetch()` calls** to `CRIBL_API_URL` and proxies them through the parent window. This is transparent to your code — just use `fetch()` normally.

**What the proxy does for you:**
- Injects authentication headers (your app never sees or handles auth tokens)
- Rewrites URLs to scope requests to your app
- Streams responses back to your app

**What this means for your code:**
- Use `fetch()` as normal — it just works
- You do NOT need to handle authentication
- You cannot override or replace `window.fetch` (it is locked)
- Requests that don't target `CRIBL_API_URL` are passed through directly (no proxy)

### URL Rewriting Rules

The proxy applies these rewrites automatically:

| What you call | What actually happens | Why |
|---|---|---|
| `fetch(CRIBL_API_URL + '/kvstore/my-key')` | Rewritten to `/api/v1/a/{yourAppId}/kvstore/my-key` | Scopes KV store access to your app |
| `fetch(CRIBL_API_URL + '/proxy/some/path')` | Rewritten to `/api/v1/a/{yourAppId}/proxy/some/path` | Scopes proxy calls to your app |
| `fetch('https://api.example.com/data')` | Rewritten to `/api/v1/a/{yourAppId}/proxy/api.example.com/data` | External calls are routed through the platform proxy |
| `fetch(CRIBL_API_URL + '/search/jobs')` | Passed through as-is | Standard API calls are not rewritten |

**Important:** Your app cannot access other apps' resources. Any request targeting a different app ID will be rejected.

### Request Timeout

Proxied requests time out after **30 seconds** if no response is received. Use `AbortController` if you need to cancel requests earlier.

## Confirming Destructive Operations

Cribl API calls act on real customer configuration and data. Some are **volatile** — they remove or irreversibly overwrite state — and have caused apps to delete things users did not expect. **Always confirm with the user before performing a volatile operation, and never trigger one automatically (e.g. on page load, render, or a background timer).**

**Volatile operations that require confirmation:**
- **`DELETE` requests** — always. This includes deleting KV store keys, config resources (inputs, outputs, pipelines, routes, lookups, etc.), and any collection or child resource.
- **`PUT` / `POST` / `PATCH` requests that overwrite or replace** existing configuration or data (e.g. replacing a pipeline definition, bulk-updating routes).

**How to confirm:**
- Require an explicit, deliberate user action (a button click) to start the operation — do not act on implicit signals.
- Before calling the API, show a confirmation prompt that names **exactly what will be affected** (the resource name/id and the action) and warns when the action cannot be undone.
- After the operation, report the outcome (success or failure) back to the user.

Read-only operations (`GET`) never need confirmation.

## Platform APIs

API endpoint definitions are available in `openapi.json` (if downloaded during project setup).

### Key-Value Store

**Do NOT use browser storage — `localStorage`, `sessionStorage`, `IndexedDB`, or cookies — for app data.** Your app runs in a sandboxed iframe where browser storage is unreliable (it can be partitioned, cleared, or blocked by the browser or platform) and is never shared across users, devices, or sessions. **Use the app-scoped KV store below for all persistence** — user preferences, app state, cached results, and any data that must survive a reload.

Each app has a scoped KV store. Use `CRIBL_API_URL` as the base — the proxy handles scoping.

| Operation | Method | URL | Body |
|---|---|---|---|
| Get | GET | `CRIBL_API_URL + '/kvstore/the/path/to/key'` | — |
| Set | PUT | `CRIBL_API_URL + '/kvstore/the/path/to/key'` | value |
| Delete | DELETE | `CRIBL_API_URL + '/kvstore/the/path/to/key'` | — |
| List keys | POST | `CRIBL_API_URL + '/kvstore/keys'` | `{ prefix: 'my/key/prefix' }` |

### Config Group Context

Cribl REST API endpoints that don't begin with `/system/` are contextual and can be called in the context of a config group using the prefix `/m/:groupId`. Config groups can be listed using the `/master/groups` endpoint.

Endpoints beginning with `/search/` should ALWAYS use `groupId` set to `default_search` — for example: `/m/default_search/search/jobs`. Never use any other group ID for search endpoints.

When asked to build a feature, always inspect Cribl REST APIs and understand the context of the request before starting to build.

### External API Calls

To call external APIs, just use `fetch()` with the full URL. The platform will automatically route these through your app's proxy endpoint. The external domain must be declared in your app's `config/proxies.yml`.

### proxies.yml — External Domain Configuration

Your app must declare every external domain it needs to access in `config/proxies.yml`. This file lives in your project's `config/` directory and gets packaged with your app. Admins can see exactly which external endpoints your app communicates with at install time.

**Schema:**

```yaml
# config/proxies.yml
# Top-level keys are domain:port pairs (port optional, defaults to 443)

api.openai.com:
  timeout: 10000          # Optional: request timeout in ms (1000–120000, default 30000)

  # Optional: verify the upstream TLS certificate chain. Defaults to `true`.
  # Set to `false` only when targeting trusted internal endpoints that present
  # self-signed or otherwise untrusted certificates.
  rejectUnauthorized: true

  paths:                   # Optional: control which URL paths are allowed
    allowlist:             # Prefix match — request path must start with one of these
      - /v1/chat/
      - /v1/models
    blocklist:             # Prefix match — these paths are always blocked (takes precedence over allowlist)
      - /v1/admin/

  headers:                 # Optional: control header forwarding and injection
    inject:                # Headers to add to every outgoing request to this domain
      x-api-key: "'static-key'"
      Authorization: "'Bearer ' + kv.openaiApiKey"
      x-custom: kv.myHeaderValue
    allowlist:             # Only forward these headers from the original request (supports wildcards)
      - content-type
      - accept
      - x-custom-*
    blocklist:             # Never forward these headers (takes precedence, supports wildcards)
      - x-internal-*
```

**Header injection expressions** support:
- String literals: `"'my-static-value'"`
- KV store lookups: `kv.mySecretKey` (resolves encrypted KV values at request time)
- Concatenation: `"'Bearer ' + kv.apiToken"`

**Security notes:**
- Sensitive headers (`cookie`, `authorization`, `proxy-authorization`, `host`, `connection`, `transfer-encoding`) are always stripped from the original request before forwarding — use `headers.inject` to set auth headers instead
- The platform validates target domains against SSRF protections (private/reserved IPs are blocked)
- Requests are rate-limited per app (100 requests/minute)
- All proxied requests use HTTPS
- Upstream TLS certificates are verified by default (`rejectUnauthorized: true`). Disable only for trusted internal endpoints with self-signed certs.

**Example — minimal config for a single API:**

```yaml
# config/proxies.yml
api.example.com:
  headers:
    inject:
      Authorization: "'Bearer ' + kv.apiKey"
```

**Example — multiple domains with path restrictions:**

```yaml
# config/proxies.yml
api.openai.com:
  timeout: 60000
  paths:
    allowlist:
      - /v1/chat/completions
      - /v1/embeddings
  headers:
    inject:
      Authorization: "'Bearer ' + kv.openaiKey"

hooks.slack.com:
  paths:
    allowlist:
      - /services/
  headers:
    inject:
      Content-Type: "'application/json'"
```

**How it connects to fetch:** When your app calls `fetch('https://api.openai.com/v1/chat/completions', ...)`, the platform rewrites this to `/api/v1/a/{yourAppId}/proxy/api.openai.com/v1/chat/completions`, looks up `api.openai.com` in your `proxies.yml`, validates the path, injects headers, and forwards the request.

### policies.yml — Product API Access Configuration

Your app can declare which Cribl product API paths it needs to access in `config/policies.yml`. This file lives in your project's `config/` directory and gets packaged with your app. Admins can see exactly which platform resources your app requires at install time.

When an admin shares your app with a user, the declared policies are automatically granted to that user for the duration of any request made through your app. Treat `policies.yml` as the complete list of Cribl API paths your app can reach — do not rely on the signed-in user's own role permissions (see **Authorize with policiesOnly** below).

**Schema:**

```yaml
# config/policies.yml
policies:
  - object: '/system/lookups'       # Cribl product API path
    actions: ['GET']                 # HTTP methods: GET, POST, PUT, PATCH, DELETE, or ['*'] for all
  - object: '/products/stream/groups'
    actions: ['GET']
```

**Rules:**
- Only declare paths your app genuinely needs — admins review these at install time
- App-scoped paths (`/a/${appId}/kvstore/*`, `/a/${appId}/proxy/*`) are granted automatically via the AppUser role when an admin shares your app — do not redeclare them here

**Worker (`/w/:wid`) vs group (`/m/:gid`) paths:** Some APIs are available at both `/w/:wid/...` and `/m/:gid/...`. Each prefix is a separate policy `object`.

- **App calls `/m/:gid/...`:** Declare those paths only.
- **App calls `/w/:wid/...`:** Declare those paths **and** the matching `/m/:gid/...` paths. Worker API requests are authorized against the group-equivalent path.

**Example:**

```yaml
# config/policies.yml
policies:
  - object: '/system/lookups'
    actions: ['GET']
  - object: '/products/stream/groups'
    actions: ['GET']
  - object: '/products/stream/groups/*'
    actions: ['GET'] # Required for matching child group paths
  - object: '/m/:gid/system/projects/*'
    actions: ['*'] # Wildcard: all methods for matching project paths
```

**Path matching:** Declaring `/products/stream/groups` covers that exact collection path only. If your app reads individual groups, include `/products/stream/groups/*` or `/products/stream/groups/:gid`; otherwise group results can be empty.

**How it works:** When your app calls `fetch('/api/v1/system/lookups')`, the platform rewrites this to `/api/v1/a/{yourAppId}/system/lookups`, checks that `GET /system/lookups` is declared in your `policies.yml`, and grants access if the requesting user was shared the app by an admin.

**Live preview:** editing `config/policies.yml`, `config/proxies.yml`, `config/schedules.yml`, or `package.json` while running `npm run dev` reloads the app automatically so your changes take effect without a manual refresh.

### Authorize with policiesOnly

New apps use the recommended **`policiesOnly`** authorization mode, which Cribl shows as **Strict mode** on the app's **Permissions** settings tab: the app can call only the Cribl product API paths declared in `config/policies.yml`, and the signed-in user's own role permissions are not available to the app.

**What this means for you:** every Cribl product API path your app calls — frontend or backend — must have a matching entry in `config/policies.yml`. Write your app as if any undeclared path returns `403 Forbidden`, even when the signed-in user has that permission in their own role. A call that succeeds today only because of the user's own role is a bug that will surface as a `403`. Declare paths as you add API calls rather than discovering gaps later.

**Older apps** may still use the signed-in user's own permissions in addition to `policies.yml`. An admin can turn **Strict mode** on or off for an installed app from that **Permissions** tab, so if users report that an app lost access, check whether an admin turned Strict mode on. Write every new app against `policies.yml` alone, under `policiesOnly`.

## Backend Endpoints

Your app can ship server-side HTTP handlers that run on the Cribl platform, alongside (or instead of) the frontend. Declare them in `config/backend.yml`:

```yaml
# config/backend.yml
runtime: js
endpoints:
  - name: hello
    script: backend/hello.ts
    # timeout: 30   # optional execution timeout in seconds (1–900, default 30)
    # memory: 256   # optional memory ceiling in MB (1–1024, default 256)
```

Each `script` is an ESM module exporting an async `onRequest(request, context)` that returns a `Response`:

```ts
// backend/hello.ts
import { greeting } from './net.js';

export async function onRequest(request: Request, context: { appId: string }): Promise<Response> {
  const res = await fetch('/api/v1/system/info'); // Cribl API — must be granted in policies.yml
  const info = await res.json();
  return new Response(JSON.stringify({ message: greeting(context.appId), info }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}
```

Write endpoints as modern ESM — npm dependencies and relative imports (`./net.js`) are welcome. `npm run build` runs **`apps build`**, which bundles each endpoint into one self-contained CommonJS file under `backend-build/`. This is required: the platform fuses each endpoint at deploy time and does **not** resolve npm packages or relative files itself, so an unbundled `import` would fail at invocation. `node:*` builtins are left external and are available at runtime. Each bundle must stay under 5 MB.

Endpoints are type-checked by `tsconfig.backend.json`, which `tsconfig.json` references — so `npm run build`'s `tsc -b` catches type errors in `backend/` before bundling. The bundle is always emitted as `.js` (a `backend/hello.ts` builds to `backend-build/backend/hello.js`) because it is generated CommonJS, not TypeScript; `apps package` rewrites the packed manifest's `script` to match. `backend-build/` is git-ignored build output — never edit it.

`apps build` loads each finished bundle to verify it really exports `onRequest`, which means your endpoint's **module top-level code runs during the build**. Keep top-level scope to declarations and imports; do the work that needs config, network, or secrets inside `onRequest`, not at module scope.

Inside a handler, `fetch()` reaches the Cribl API with relative paths (e.g. `/api/v1/system/info`) and any external domain declared in `proxies.yml`. Invoke a deployed endpoint at `/api/v1/a/{yourAppId}/endpoints/{name}`.

**Permissions are not declared in `backend.yml`** — it is compute-shape only. Cribl API access lives in `config/policies.yml` and external egress in `config/proxies.yml`; both apply app-wide, to the frontend and every backend endpoint alike. Grant a backend endpoint's Cribl API calls the same way you grant the frontend's.

**If your app is frontend-only, delete:**
- `config/backend.yml`
- `backend/*`
- `tsconfig.backend.json`, and its entry in root `tsconfig.json`'s `references`
- `config/schedules.yml` — schedules are only ever cron calls to a backend endpoint; with no backend the platform never reads this file

Leave the `apps build` step in `package.json` — it's a no-op without a manifest, and removing it breaks a backend added later.

### Lifecycle Hooks (hooks.upgrade / hooks.uninstall)

Your app's backend can also declare handlers the platform calls automatically on two lifecycle
events — never over HTTP, and never on a cron. Declare them in `config/backend.yml` alongside (or
instead of) `endpoints`:

```yaml
# config/backend.yml
runtime: js
hooks:
  upgrade:
    script: backend/onUpgrade.ts
    # timeout: 30   # optional execution timeout in seconds (1–300, default 30)
    # memory: 256   # optional memory ceiling in MB (1–1024, default 256)
  uninstall:
    script: backend/onUninstall.ts
    # timeout: 30   # optional execution timeout in seconds (1–60, default 30)
    # memory: 256   # optional memory ceiling in MB (1–1024, default 256)
```

A hooks-only app — no `endpoints` at all — is valid: declare at least one of `hooks.upgrade` or
`hooks.uninstall` and omit `endpoints` entirely. `hooks`, like `endpoints`, is optional, but the app
must declare at least one of the two.

Each hook `script` exports the same `onRequest(request, context)` shape an endpoint does, and builds
through the identical `npm run build` → `apps build` pipeline: bundled into one self-contained
CommonJS file under `backend-build/`, inlining npm dependencies and relative imports, staying under
5 MB. The hook names (`upgrade`, `uninstall`) are reserved by the platform — you never choose or
route to them yourself.

**When each hook runs:**
- **`upgrade`** — once per upgrade, as soon as the new backend version is live. While the platform
  still owes your app this hook — from the start of the upgrade's deployment until the hook
  finishes — the app's `endpoints` are refused with a retryable `503` and its scheduled runs are
  refused too, so a migration does not run underneath live traffic. Both resume the moment the hook
  finishes, whether it succeeded or failed. Use it for data migrations against the app's own KV
  store or external state. The hold is not a lock you can rely on: it lives only in the Leader's
  memory, so a Leader restart mid-upgrade drops both the pending hook and the hold. Write the
  migration to tolerate the old and the new data shape anyway, or converge lazily on read.
- **`uninstall`** — once, before the app's files, roles, secret mappings, and KV store are removed.
  Use it to clean up anything outside the app's own KV store that uninstall would otherwise orphan
  (external resources, third-party subscriptions, etc.) — the platform tears down KV state for you.

**Request payload:** the platform `POST`s a JSON body to the hook's `onRequest`, the same way it
does for an endpoint HTTP request or a scheduled call:

```jsonc
// hooks.upgrade
{ "event": "upgrade", "appId": "my-app", "fromVersion": "1.2.0", "toVersion": "1.3.0", "triggeredAt": "2026-01-01T00:00:00.000Z" }
// hooks.uninstall
{ "event": "uninstall", "appId": "my-app", "version": "1.3.0", "triggeredAt": "2026-01-01T00:00:00.000Z" }
```

**Response contract:** a `2xx` response means the hook succeeded; anything else (non-2xx status, a
thrown error, or exceeding the configured `timeout`) means it failed:
- A failed `upgrade` hook is logged on the Leader and nothing more. The upgrade itself has already
  completed, and a failed hook never holds your app's traffic: the `503` is lifted as soon as the
  hook returns, so the app keeps serving the new version and its schedules fire again. The platform
  never retries the hook — there is no state for it to roll back to. Detecting and recovering from a
  half-applied migration is your app's own responsibility.
- A failed `uninstall` hook does not stop the uninstall by default. The hook always runs before
  teardown when the app's backend is deployed — `force` never skips it — and `force` is the default
  for `DELETE /api/v1/apps/{id}`, so a failure is logged on the Leader and the teardown proceeds
  anyway. A caller that passes `force=false` gets the uninstall refused with a `502` and the app left
  wholly intact. Don't rely on either behaviour from your app's own code.

**Hooks must be idempotent.** A hook can be invoked more than once over an app's life: every
upgrade to a new version calls `upgrade` again, and an uninstall refused by a failed hook under
`force=false` leaves the app installed, so the next uninstall attempt calls `uninstall` again. Write
both so a repeat call converges to the same end state rather than double-applying a change.

**Permissions are the same as your endpoints.** A hook's `fetch()` calls are authorized the same way
an endpoint's are — through `config/policies.yml` for the Cribl API and `config/proxies.yml` for
external egress, both app-wide. A hook never gets the invoking admin's own permissions, only what the
app itself declares.

**Callback rate limit.** Every `fetch()` a hook (or an endpoint) makes back into the Cribl API counts
against the same per-installation callback limit — 50 requests/minute by default
(`apps.appBackendMaxCallbacksPerInstallation`), operator-tunable. A hook that needs to touch many KV
entries will blow through that limit with one request per key; use the bulk KV operations instead:

| Operation | Method | URL | Body |
|---|---|---|---|
| Scan a page of entries | POST | `/api/v1/kvstore/scan` | `{ prefix: 'my/key/prefix', cursor, limit }` — one **page** of `{ key, value }` entries, not the whole prefix |
| Bulk write | POST | `/api/v1/kvstore/bulk` | a JSON array of `{ key, value }` entries, written in one call |

(Relative paths, as everywhere else in a backend handler — `CRIBL_API_URL` is a frontend-only
global and the app context comes from the hook's own token.)

`scan` is **cursor-paginated**; it does not return the whole prefix in one call. It answers
`{ items, count, nextCursor }` — `items` is this page's `{ key, value }` entries in ascending key
order, `count` is the total the whole prefix would return (not this page's size), and `nextCursor`
is present **only while more entries remain**. To read a prefix in full, loop: pass the previous
response's `nextCursor` back as `cursor`, and stop only when `nextCursor` is absent. `limit` caps a
page at 1000 entries by default (a larger value is clamped to 10000), and a page also closes at
4 MiB of accumulated value bytes — so a page shorter than `limit` does **not** mean you are done,
only a missing `nextCursor` does. Treat `nextCursor` as opaque: pass it back verbatim, never
construct or parse one. Encrypted values are omitted from both `items` and `count`.

`bulk` takes a JSON array of `{ key, value }` objects — at most 10000 per request, duplicate keys
rejected with a `400`, and no `?encrypted=true` support (an encrypted entry has to be written one
at a time with `PUT /api/v1/kvstore/{key}`).

Migrating many KV entries in an `upgrade` hook: `scan` the old-shape keys a page at a time,
transform the page in memory, `bulk`-write the new shape, then follow `nextCursor` and repeat until
it is absent — a couple of requests per page instead of one `GET`/`PUT` pair per key. Ignoring
`nextCursor` silently leaves every entry past the first page unmigrated.

**If your app declares neither hook,** omit `hooks` from `config/backend.yml` entirely — there is no
empty-object placeholder to leave behind.

### Scheduled Functions (schedules.yml)

Backend endpoints can also run on a cron, via the platform Schedule API. Schedules require a
backend — if your app is frontend-only, delete `config/schedules.yml` too. There is no `onSchedule`
handler and no `schedule:` field on an endpoint in `config/backend.yml` — a schedule is just an
automatic call to an endpoint you already declared there. The platform POSTs a JSON body to the
endpoint's `onRequest` at fire time, the same handler it uses for HTTP requests.

Three paths, do not mix them up:
- **Authoring / scaffold:** `config/schedules.yml` — same pattern as `config/policies.yml` and `config/proxies.yml`.
- **Pack `.tgz`:** `default/schedules.yml` (the packer copies `config/schedules.yml` here automatically).
- **Installed on the Leader:** `default/<appId>/schedules.yml`. This is the Leader's installed view — never write this path in your project.

Top-level keys in `config/schedules.yml` are schedule ids. Each record has `endpoint`, `cronSchedule`
(five-field UTC cron), and an optional `bodyExpression` (a JS expression evaluated at fire time; its
result is POSTed as the body). Do **not** nest an `id:` field inside a record — the top-level key is
the id. Up to 10 schedules per app.

```yaml
# config/schedules.yml
tick:
  endpoint: tick
  cronSchedule: '0 * * * *'
  # bodyExpression: '{ scheduleId, scheduledFor }'
```

**Do NOT:**
- Add an `onSchedule` handler — endpoints export only `onRequest`.
- Add `schedule:` (or cron) to an endpoint in `config/backend.yml` — it stays compute-shape only.
- Write `default/<appId>/schedules.yml` in your project — that path belongs to the installed app on the Leader.

## React Router

When using React Router, set the basename to `window.CRIBL_BASE_PATH`:

```jsx
<BrowserRouter basename={window.CRIBL_BASE_PATH}>
```

## Navigation

The platform synchronizes navigation between your app and the parent Cribl UI. If you use `history.pushState()` or `history.replaceState()`, the parent URL bar will update to reflect your app's current route. Navigation changes from the parent are also forwarded to your app as `popstate` events.

### Linking Out of Your App

Your app runs in a sandboxed iframe, so to leave the app, set `target="_top"` (current tab) or `target="_blank"` (new tab) explicitly.

**Recommended for internal navigation: use a client-side router** (React Router, Vue Router, TanStack Router, etc.) configured with `basename={window.CRIBL_BASE_PATH}`, and navigate with the router's `<Link>` (or equivalent). You get SPA-style transitions, automatic integration with the platform's URL sync, and no risk of the absolute-path pitfall in **Avoid** plain `<a>` tags.

| Intent | Markup |
|---|---|
| Stay inside your app (recommended) | `<Link to="/page">` from your router, with `basename={window.CRIBL_BASE_PATH}` |
| Leader UI, current tab | `<a href="/search/jobs/123" target="_top">` |
| Leader UI, new tab | `<a href="/search/jobs/123" target="_blank">` |
| External URL, current tab | `<a href="https://docs.cribl.io/..." target="_top">` |
| External URL, new tab | `<a href="https://docs.cribl.io/..." target="_blank">` |

**Live preview (`npm run dev`):** absolute paths resolve against your dev server, not the Leader UI, so `target="_top"` won't reach Cribl. Test those in installed mode.

## Theming (Light and Dark Mode)

The Cribl shell owns the theme — the user toggles light/dark in the Cribl account menu, and your app follows. **Do NOT build your own theme switcher, and do not persist a theme of your own.** Your app must work in both themes.

Your app runs in a cross-origin sandboxed iframe and cannot read the host's DOM, so the platform pushes the theme to you:

| Channel | What it is | When it arrives |
|---|---|---|
| `CRIBL_APP_LAYOUT` postMessage, `theme: 'light' \| 'dark'` | The source of truth. Theme your UI from this. | Shortly after your document loads, and again on every toggle |
| `prefers-color-scheme` inside your iframe | The host makes this track the **Cribl** theme instead of the OS. A first-paint hint only. | At first paint, before your JS runs |

### Apply the theme from `CRIBL_APP_LAYOUT`

`@capra/theme` puts the light tokens on `:root` and the dark overrides under a `.dark` class, so re-theming the whole app is a single class toggle. Install this once at startup, before you render:

```ts
// src/host-theme.ts
export type HostTheme = 'light' | 'dark';

/** Applies the Cribl shell's theme to this document. Returns a teardown fn. */
export function installThemeBridge(onTheme?: (theme: HostTheme) => void): () => void {
  const onMessage = (event: MessageEvent) => {
    if (event.source !== window.parent) return; // any frame can post to yours
    const data = event.data as { type?: string; theme?: HostTheme } | null;
    if (data?.type !== 'CRIBL_APP_LAYOUT') return;
    if (data.theme !== 'light' && data.theme !== 'dark') return;
    document.body.classList.toggle('dark', data.theme === 'dark');
    onTheme?.(data.theme);
  };

  window.addEventListener('message', onMessage);
  return () => window.removeEventListener('message', onMessage);
}
```

Call `installThemeBridge()` from `src/main.tsx`, before `createRoot(...).render(...)`. Rules:

- Use `classList.toggle('dark', ...)` — never assign `className`, that wipes any other class on the element.
- Scope the class at `<body>` (or `<html>`): Capra portals overlays such as drawers and toasts outside your component tree, so a class on an inner wrapper leaves them light.
- Need the theme in React (an illustration, a chart palette, a canvas color)? Pass `onTheme` and keep it in state — do not read the class back out of the DOM.
- Libraries other than Capra (antd, MUI, a charting lib) do not see `.dark`. Hand them the theme yourself — e.g. antd's `ConfigProvider` dark algorithm.

### First paint

`CRIBL_APP_LAYOUT` cannot arrive before your first paint, so markup that renders before your JS — a loading skeleton in `index.html`, a splash background — has to guess. Key it off `@media (prefers-color-scheme: dark)`, which the host points at the Cribl theme by setting `color-scheme` on your iframe. Never theme components off it: it is a fallback only, it does not reflect a toggle, and Safari (WebKit) ignores the embedder's color scheme, so it can be wrong for a frame. Also add `:root { color-scheme: light dark; }` so browser-painted surfaces (scrollbars, native form controls) follow the shell.

### Make both themes work

- Every color comes from a design token, via the `token()` function in CSS — a hardcoded `#fff` or `#1a2532` is wrong in one of the two themes.
- Do not hand-write `.dark` rules to patch a token that looks off; pick the semantically correct token instead.
- Before calling a UI change done, toggle dark mode in the Cribl account menu with your app open and check both themes.

## Cribl Marketplace listing

- Root `README.md` is the customer-facing Marketplace overview. Write it in Markdown; raw HTML is ignored.
- Use `AGENTS.md` for developer guidance that should not appear in the Marketplace.
- `tags.product` accepts `stream`, `edge`, `search`, `lake`, and `insights`. It defaults to an empty array.

## UI/UX

Use the Capra design system for all UI code unless the user explicitly opts out.

Before writing any UI or page code, fetch <https://capra.cribl.io/llms.txt> and follow the absolute links it lists — first to the Page Templates index, then to the specific template page for what you're building. Do not skip this fetch: Page Templates define how pages should be structured, and generic React/frontend patterns are not a substitute for them. If more than one template could apply, ask the user which one to use.

**Best Practices**

- In CSS, always use design tokens when available. Always use the custom `token()` function to reference design tokens. Never use a CSS variable directly. Tokens are what make light and dark mode work — see **Theming**.
- React components, both from `@capra/core` and `@capra/icons`, should rarely have CSS classes applied. Adding margins or spacing should happen outside the component with wrappers.
- Don't write CSS selectors that depend on Capra component internals, classes, or HTML structure.
<!-- @cribl/apps:managed:end -->

---

# Datagen Studio — developer notes

Everything above this line is the platform-managed block, rewritten in place by
`npx apps upgrade`. Everything below is this project's own documentation and is
never touched by that command. Customer-facing content belongs in `README.md`
(the Marketplace listing); this file is for developer and architecture detail
that should *not* appear in the Marketplace.

## Which platform this is on

This app is on the **Cribl Apps platform** (not the older Pack model), with the
**Capra** design system. Concretely that means:

- Globals are `CRIBL_API_URL` and `CRIBL_BASE_PATH` only. **There is no
  `CRIBL_AUTH_TOKEN`** — the platform intercepts `fetch()` and injects auth
  transparently. Never attach an `Authorization` header for a Cribl call.
- `config/proxies.yml` is **domain-keyed** (`host:port` top-level keys) with
  `headers.inject` JS-expression strings — not the Pack model's named proxies
  with a `baseUrl` field.
- Packaging is `apps package`, not a hand-rolled tgz script.

The generic `Cursor_Projects/AGENTS.md` at the workspace root describes the
**older Pack model** and is wrong for this project. Prefer this file and the
managed block above it.

## Two engines, held to each other

Generation exists twice on purpose:

| | `src/engine/` (TypeScript) | `tools/` (Python) |
|---|---|---|
| Runs in | the browser | offline CLI |
| Used for | the app itself; interactive, one parser at a time | bulk work — produced the 304 pre-generated vendor files |
| Entity pinning | yes (`entities.ts`) | **no** |
| Full corpus | ~8s | ~78s |

`src/engine/corpus.test.ts` runs all 6,022 definitions and asserts the
aggregate, holding the port to the Python numbers:

| Metric | Python | TypeScript |
|---|---|---|
| Conditions satisfied | 98.5% | 98.49% |
| Mean field coverage | 89.9% | 89.94% |
| Median field coverage | 100% | 100% |
| Parsers at 100% coverage | 55.6% | 55.58% |
| JSON well-formed | 85.0% | 85.00% |
| Hard errors | 0 | 0 |

That parity test is the reason to think twice before widening what the two
engines share. Adding a feature to only one is cheap; adding it to both widens
the contract the test has to pin.

One dialect difference is worth knowing: these are Python/Java-flavoured
patterns, and JS rejects inline `(?i)` outright. It is hoisted to a whole-regex
`i` flag (`src/engine/regexDialect.ts`), which is slightly broader than the
original. The direction is safe — a looser match can satisfy more field regexes
but can never fabricate structure.

## Bootstrapping a clone

The parser-definition corpus is third-party and **not vendored** — it is ~68 MB
and carries its own `.git`, which would become a broken gitlink. Point
`CORPUS_DIR` at a checkout instead:

```bash
npm install
CORPUS_DIR=/path/to/definitions npm run corpus
npm run build
```

`CORPUS_DIR` must be a directory laid out as `<corpus>/<Vendor>/<Product>/Ps/*.md`.
Without it, `npm run corpus` fails with instructions rather than exporting an
empty catalogue, and `npm run package` refuses to build an app with no
definitions in it. `npm run corpus` exports **both** `index.json` and
`mitre.json`; packaging checks for both.

Everything under `public/corpus/`, `dist/`, `build/`, `datagen/` and
`vendor-data/` is generated or third-party and is gitignored.

## Naming normalization

Upstream product naming is rewritten out of every config string as it is read
(`tools/parser_config.py`, `SCRUB_RULES`), so nothing downstream — generated
events, notes, filenames, vendor labels — carries it.

The rewrite is applied to the **field patterns as well as the values they
match**, which is why it costs nothing: a pattern anchored on `collector_host=`
matches a line containing `collector_host=`. Verified identical before and
after — 98.5% conditions, 89.9% mean coverage, 85.0% well-formed JSON.

Two things about it that are easy to break:

- **The first rule is case-sensitive on purpose.** Matching insensitively
  rewrote a product *directory* name and corrupted vendor labels. Don't
  "tidy" that into a case-insensitive match.
- `vendor-data/` is a read-only cache of the upstream corpus and is **not**
  modified. Normalization happens on read, so the cache stays re-cloneable and
  results stay reproducible against upstream.

`NOTICE` names the upstream corpus deliberately. Apache-2.0 section 4 requires
retaining attribution for a derivative work, and the packaged `.tgz` is a
distribution. The scrub applies to generated output, not to the attribution
file — do not "scrub" `NOTICE`.

## Correctness model

The two config blocks are treated very differently, and that asymmetry drives
the whole design:

- **`Conditions` are mandatory.** Plain substring checks. A line is only valid
  if every one is present. They are also the single most informative part of the
  config, because they often name keys that no field regex touches.
- **`Fields` are opportunistic.** Each regex is applied independently; one that
  does not match simply extracts nothing. So they are *soft* targets, and the
  fraction satisfied is a quality score, not a pass/fail.

So both are reported: conditions satisfied (correctness) and field regexes
matched (quality). Nothing is assumed — the generated line is re-tested against
the original patterns, and output includes the field table the parser would
actually extract from it.

## How generation works

1. **Tolerant config read** (`tools/parser_config.py`). The published HOCON is
   often malformed — unbalanced braces, missing commas between array entries. It
   is scanned rather than parsed. Triple-quoted regexes mean runs of 4+ quote
   characters are common (`""""key":"""`), handled by the rule that a run of
   *n* ≥ 3 quotes contributes *n* − 3 characters to the string body.

2. **Template resolution.** The doc generator leaves `${X.y.Fields}` in place
   *and* appends the referenced template body to the same file, so unioning every
   `Fields` array in a file resolves nearly all references locally. Safe to
   over-include, since unmatched field regexes are harmless.

3. **Semantic substitution** (`tools/field_values.py`, `src/engine/fieldValues.ts`).
   Each `({name}inner)` group's name is looked up for an ordered list of
   candidate values; the first that `fullmatch`es `inner` wins and is spliced in
   as an escaped literal. This is why `({user}Root)` yields `Root` while
   `({user}[^"]{1,2000})` yields a realistic username — correctness is enforced
   either way. Nested groups are handled **outermost-first, right-to-left**;
   replacing an inner group first invalidates its parent's offsets.

4. **Structural generation** (`tools/log_synth.py`, `src/engine/synth.ts`). The
   remaining regex is walked as an AST — `sre_parse` in Python,
   `@eslint-community/regexpp` in TS — emitting one concrete character per node,
   so literal keys, delimiters and quantifiers come out verbatim. Optional
   whitespace is decided from the threaded `tail` character rather than a
   context-free guess: a space after `:` reads like real JSON, a space before a
   closing quote does not.

5. **Two assembly strategies, ranked** (`tools/reverse_log.py`,
   `src/engine/generate.ts`). Both are built for every parser and the
   better-verifying one wins:

   - *Flat concatenation.* Fragments bucketed by anchor key (so eight regexes
     probing one JSON key don't become eight duplicate members), joined per
     detected wire format. Best for CEF, key=value and syslog.
   - *Tree assembly* (`tools/json_tree.py`, `src/engine/jsonTree.ts`). A key
     **path** is inferred per capture group and a real object tree is built, then
     serialized. Best for nested JSON. Separator style is not recoverable from
     the config, so all three styles are tried and the one satisfying the most
     constraints is kept.

   Each assembler runs under **four generation policies** — whether an
   alternation resolves to its shortest or first-non-empty branch, crossed with
   whether an *optional* wide span gets filler or stays empty. Ranking is
   `all conditions satisfied` > `well-formed JSON` > `field coverage` >
   `cosmetic preference`. Malformed JSON is disqualifying for datagen output
   even when it would match more field regexes, and because every policy is
   verified independently, a cosmetic preference can never cost coverage.

   The optional-span policy exists because filling a span whose minimum length
   is zero produced scaffolding with no delimiter, jammed against a real value:
   `\Wsuser=[^=]{0,2000}?(({user_email}...))` came out as
   `suser=FILLMEjdeslauriers@corp.example.com`. Leaving it empty is preferred,
   but a handful of parsers have *other* patterns that only match when the span
   is non-empty, so both are tried.

   Any still-unsatisfied condition is then injected in a shape that preserves
   the format, and reported separately — those are placeholders, not recovered
   data.

6. **Variation.** Samples are re-run with an increasing `variant`, which rotates
   each field's candidate list and shifts the instant behind every timestamp.
   Timestamp *format* ordering stays fixed, because the regex pins the format
   while the instant is free. Every variant is verified independently and
   duplicates are dropped.

7. **Sanitization.** `sanitize()` strips embedded newlines. 364 parsers (6%)
   have a literal newline inside a field pattern, and without this an event
   becomes two broken events on replay — physical line count must equal event
   count exactly.

### Self-delimiting filler

Required filler often sits flush against a literal or a real captured value —
`[^"]{1,2000}?({user}...)` leaves no room for a separator, and none can be
invented because the character class may forbid it. So the token carries its own
boundary, in whatever form the surrounding class permits: `<FILLME>`,
`[FILLME]`, `_FILLME_`, `-FILLME-`, `.FILLME.`, falling back to bare `FILLME`
only when no punctuation is legal (2 occurrences in the entire corpus). Across
all 6,022 parsers, **zero filler tokens end up ambiguous about where they start
and stop.** `tools/jam_check.py` measures that.

If you change this, note that the adjacency test must look *outside the whole
token* — an earlier version's character class included `_`, `.` and `-`, so
`_FILLME_` counted itself as jammed.

## What it cannot recover, by construction

- **The original line.** Infinite preimage. You get a member of the matched
  language, not the source.
- **Field order.** Field regexes match independently and mostly unanchored.
- **Values of keys named only in `Conditions`.** The key is known; the value is
  not. These appear as `placeholder` and are counted as injected.
- **Un-captured scaffolding.** A CEF header the parser never captures beyond
  `|Vendor|Product|` cannot be rendered faithfully — the information is not in
  the config. This is the lossy direction of a capture group, not a bug.

## The offline generator

```bash
# find a parser (searches name, vendor, product, data type)
python3 -I -W ignore::DeprecationWarning tools/make_sample.py --find cloudtrail

# one parser -> datagen file + NOTES.md
python3 -I -W ignore::DeprecationWarning tools/make_sample.py --parser <name> --out samples

# every vendor at once, into datagen/ (plus _index.tsv catalogue)
python3 -I -W ignore::DeprecationWarning tools/emit_datagen.py --corpus "$CORPUS_DIR" --out datagen --samples 10

# inspect one parser's reconstruction and verification in detail
python3 -I -W ignore::DeprecationWarning tools/reverse_log.py <path-to-parser.md> -v

# verification stats across all 6,022 parsers
python3 -I -W ignore::DeprecationWarning tools/reverse_log.py --corpus "$CORPUS_DIR"
```

`-W ignore::DeprecationWarning` is not optional: many parsers use `(?i)`
partway through a pattern, which Python deprecated. `-I` is for running against
an untrusted corpus checkout.

### Bulk output

One file per vendor, raw lines, no JSON envelope, extension following the
detected format: `.json` when every line is a complete JSON document (NDJSON),
`.log` for CEF, LEEF, key=value, syslog, or JSON behind a prefix. A vendor whose
parsers disagree gets `.log`, which replays correctly either way.

| | |
|---|---|
| Vendor files written | **304** (303 `.log`, 1 `.json`) + `_index.tsv` |
| Total sample lines | **55,796** (~24 MB) |
| Parsers with a full set of 10 | 5,472 (**90.9%**) |
| Parsers all-conditions-clean | 5,929 (**98.5%**) |
| Parsers yielding only 1 line | 456 (**7.6%**) |
| Parsers yielding nothing | 1 |

Hand-finishing needed, per event line:

| | |
|---|---|
| Usable as-is, nothing flagged | 25,000 (**44.8%**) |
| Contains a `FILLME` token | 28,462 (**51.0%**) |
| Contains `placeholder` | 2,978 (**5.3%**) |
| Filler with ambiguous bounds | **0** |

Physical line count equals event count exactly (55,796).

Sample sets only contain lines that satisfy every condition and are not
malformed JSON. If a parser cannot produce ten distinct passing lines, fewer are
written rather than padding with duplicates. `datagen/_index.tsv` records which
parser produced which lines with its sample count, format, coverage and status,
so a weak sample set is visible rather than buried in a 304-file dump.

An earlier flat-concatenation-only version scored higher raw coverage (95.4%
mean, 71.9% at full coverage) but only **8.9%** well-formed JSON. For datagen
output that was the wrong trade, which is why ranking now treats malformed JSON
as disqualifying.

## Data-quality findings in the published corpus

Worth knowing before building anything else on it:

- **Patterns that cannot terminate.** Palo Alto NGFW's `pan-virus-alert` carries
  `,THREAT,([^,]{0,2000}.){55}({host}[^,]{1,2000}),`. Splitting a subject across
  55 variable-length groups is astronomically ambiguous, and CPython's `re` does
  not check signals while matching, so it cannot be interrupted once started.
  `redos_risk()` detects this shape **statically**; such patterns are excluded
  from the coverage denominator rather than scored as misses.
- **Truncated patterns.** The same file ends mid-regex: `,THREAT(,[^,]{0,2000}){40`.
- **Mid-pattern inline flags.** `(?i)` partway through a pattern
  (`"{1,20}(?i)accountId`). Deprecated in Python, invalid in JS.
- **Malformed HOCON throughout.** Strict parsing is not an option.

## Known weaknesses

**Uncaptured positional scaffolding.** JSON output is good; CEF and syslog are
functionally correct but cosmetically synthetic, structurally rather than
fixably. A parser pulling severity from a CEF header with
`\|[^|]*\|[^|]*\|[^|]*\|({alert_severity}[^|]*)\|` tells you four
pipe-delimited fields precede severity and *nothing whatever* about their
contents. CEF assembly fixes what it can — a real
`CEF:0|Vendor|Product|1.0|Sig|Name|5|` header from the parser's own
`Vendor`/`Product` plus any `|Vendor|Product|` segment pinned by a condition —
but where a parser captures header fields *positionally*, flat assembly wins on
coverage and the filler stays.

**Nested-structure patterns.** The remaining 15% of JSON bodies that do not
parse are mostly parsers whose patterns straddle nested structure in ways
key-path inference misreads — a wildcard crossing an object boundary makes a
child look like a sibling, or vice versa. Those lines still satisfy their
conditions; `_index.tsv` flags them.

**Flattening cost is measured.** Dropping newlines takes mean field coverage
from 91.1% to 89.9% and full coverage from 58.5% to 55.5%, since a pattern
requiring a newline can no longer match. No `Conditions` anywhere contain a
newline, which is why condition satisfaction is unaffected at 98.5%.

## Attack scenarios

The baseline datagen runs continuously; a scenario is a point-in-time burst
fired on demand from the Attack Scenarios view.

**Transport is HTTP, and from the SPA that is not a preference** — a static page
has no raw socket API, so TCP is unavailable. It is also the better fit: an HTTP
response is an acknowledgement, whereas a raw TCP write only confirms bytes left
the process. Silent loss is the worst failure mode for a one-shot injection,
because you would conclude a detection is broken when the events never arrived.

Splunk HEC `/services/collector/event` is the implemented transport. `/event`
rather than `/raw` because scenario events are deliberately back-dated across
the window before the trigger, and **that spread is the attack chain**. `/event`
carries an explicit per-event `time` in epoch **seconds**; `/raw` would leave
the receiving source to stamp arrival time and collapse the chain into one
instant.

> Not chosen: the **Cribl HTTP** source. It looks like the natural target but is
> documented as Cribl-to-Cribl transfer only, distributed deployments only, and
> with no event breaker support — so it cannot recover the timestamps.

Setup: expose a Splunk HEC source, then declare its literal `host:port` as a
top-level key in `config/proxies.yml` with a `headers.inject` expression for the
token. The app calls `fetch()` with the real external URL and the platform
rewrites it — there is no proxy *name* and no `baseUrl` field on this platform.
Prefer `Authorization: "`Splunk ${kv.hecToken}`"` over a hardcoded token so the
packaged artifact carries no credential.

**Run id and dry run.** Every event carries `fields.datagen_run_id`, e.g.
`credential-phishing-20261119T015253Z-io2g`. Without it, firing the same
scenario twice produces two indistinguishable overlapping chains. Dry run shows
the exact bytes before anything is sent, which matters more than usual here: the
wire details were never validated against a live instance, and the credential is
injected out of sight by the proxy layer. Credentials are redacted in the
preview and in the downloadable payload. Delivery reports each request
separately rather than collapsing to one success flag — partial delivery is a
real outcome, and rounding it up would mean claiming a chain landed when half of
it did not.

New transports implement the `Transport` interface in
`src/engine/transport.ts`; the shape most likely to need correcting is isolated
behind that one boundary.

### Stack planning

`planStack()` runs **before** generation and picks one product per category, so
a chain cannot draw endpoint events from two competing vendors — the exact tell
the whole design exists to prevent. A greedy per-step choice did exactly that.
Category tie-breaks go by corpus `nParsers`, not alphabetically; alphabetical
order filled stacks with obscure A-named vendors.

### Entity pinning

`src/engine/entities.ts` maps roles (`actor`, `actorEmail`, `target`, `host`,
`srcIp`, `uri`, `process`, `file`, …) onto the many CIM-ish field names each can
appear under, with a reverse index. A pinned value is a **preferred candidate**,
still gated by `fullmatch` against the field's own regex — so pinning can never
fabricate a line that the parser would reject. `entityReport()` reports landed,
rejected **and unapplied** separately; "not applied" must never read as
"applied".

The `uri` role exists because exploit payloads were never reaching the wire:
varying `file` did nothing for web parsers, which capture `url`/`uri`.

### Agent swarm test case

`AGENT_SWARM` in `src/scenarios.ts` is a deliberately different *shape* — the
signal is cardinality, rate and breadth, not a sequence of distinctive events:
116 events across 7 steps, 46 minutes, 13 egress addresses, 20 accounts, 12/12
payloads on the wire, median gap under 20s.

A detection for this keys on distinct-source-count, distinct-target-count and
events-per-minute, so **one event per step could never trigger it**. Hence
`repeat` / `spreadSec` / `vary` on a step. Holding everything constant would
emit the same event N times, which reads as a replay rather than a swarm.

Two authoring constraints that are not arbitrary:

- The obvious external-recon techniques (T1595, T1590/T1592/T1589) are **not in
  the corpus at all** — the mappings cover telemetry an enterprise can actually
  see, and pre-compromise internet scanning largely is not. The chain starts
  where observability starts.
- Account enumeration (T1087) sits on **endpoint**, not identity: no identity
  product in the corpus covers both T1087 and T1110 — the product sets intersect
  at **zero** — so putting both on identity would force two PAM vendors into one
  category. All 15 endpoint products covering T1087 also cover T1135.

Burst steps render as collapsible groups (count, span, events/minute); 116
stacked editors were unusable. Editing stays per-event.

### Composer

The composer's point is not the form — it is catching two failure modes that are
invisible until generate time, both hit while hand-authoring the built-ins:

- **An unresolvable pair.** A (technique, category) combination with nothing
  behind it yields a step that silently produces no events. The category picker
  shows live parser and product counts, and a dead end is named with the
  alternatives.
- **An incoherent category.** Two steps in one category whose product sets do
  not intersect force the stack to draw from two vendors of the same type. A
  step is blamed only when **removing it would leave the rest coherent**; if two
  are jointly responsible, none is blamed.

Offsets count backward from the trigger, so a well-ordered chain descends.
Out-of-order offsets are flagged with a one-click re-space.

Saved scenarios go to the app's **KV store** (`custom-scenarios`), never browser
storage — the platform forbids `localStorage`/`sessionStorage`/`IndexedDB` for
app data because this app runs in a sandboxed iframe where it can be partitioned
or cleared. Editing a built-in and saving **forks** it to a new id rather than
shadowing it: built-ins live in code, and a duplicate id would collide on React
keys, run ids and filenames.

## Packaging notes

- `npm run package` → `apps package` (which runs the build) then
  `scripts/inject-notice.mjs`. The packer does **not** include `LICENSE` or
  `NOTICE`, so that script re-opens the produced `.tgz` and adds both at its
  root, preserving the `./`-prefixed entry convention the packer uses.
  Apache-2.0 section 4(d) requires `NOTICE` travel with the distribution.
- `apps package` **increments the version on every run** — patch by default.
  Use `-- --minor`, `-- --major` or `-- --version X.Y.Z` to choose.
- `cribl.createAppScriptVersion` in `package.json` is the **migration cursor**
  for `apps upgrade`, and it is forward-only. Do not hand-set it to the current
  spec version: that makes every migration look already-applied and they
  silently no-op. This happened — the cursor was stamped at the ceiling during a
  hand-migration, which is why `config/policies.yml` was missing for a while.
  Let `apps upgrade` own that field.
- This app is **frontend-only**: no `config/backend.yml`, no `backend/`, no
  `tsconfig.backend.json`, no `config/schedules.yml`. `apps upgrade` will
  backfill all four (they are purely additive); remove them again unless a
  backend is genuinely wanted. Keep the `apps build` step in `package.json` —
  it is a no-op without a manifest.
- `config/policies.yml` is **empty on purpose** and should stay that way unless a
  Cribl product API call is actually added. Note that `apps upgrade`'s backfill
  grants `/system/info` for the sample endpoint it also adds.
- A `logo.png` at the project root (≤ 350×350, ≤ 2 MiB) would be picked up by
  the packer. There isn't one, so the default App icon shows.

## Fork: UEBA baseline

A planned fork generates a **normalized behavioural baseline** for a set of
credentials, which the attack scenarios here are anomalous *relative to*. Notes
for whoever picks that up:

- Both variation mechanisms here are **strictly deterministic by design** —
  `scenarioClocks()` spaces events exactly, `variedValue()` is
  `pool[k % pool.length]` round-robin. That regularity *is* the swarm detection
  signal. A baseline needs the opposite, and it is not simply randomization:
  structured variance (stable per-identity host/app preferences, diurnal and
  weekly curves, session-clustered inter-arrivals, long-tailed per-identity
  volume, a rare-but-legitimate tail, and a **seed** rather than accidental
  determinism).
- The credential roster must be **shared** between baseline and attack, not
  passed across a repo boundary — otherwise the attack uses identities the model
  never saw and every detection is trivially "first time seen".
- Baseline generation is an offline/bulk workload and does not belong in the
  browser. The natural home is a Node CLI over the **existing TS engine** (which
  already has the entity model), rather than porting entities into Python and
  widening the parity contract.
- The Apps platform supports **backend endpoints** (`config/backend.yml`) and
  **scheduled functions** (`config/schedules.yml`, cron calls to an endpoint) —
  which is a genuinely different option for a continuously-running baseline than
  pre-generated looping files. Both were pruned from this app as a frontend-only
  release; the scaffold for them is in `node_modules/@cribl/apps/assets/`.
