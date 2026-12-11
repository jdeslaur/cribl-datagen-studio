@AGENTS.md

## This is a workspace root, not an app

The Cribl apps live under `packages/`. Each one has its **own** `AGENTS.md` and
`CLAUDE.md` holding the platform-managed Cribl App Platform Developer Guide.

- Platform work in an app → read `packages/<app>/AGENTS.md` first.
- `npx apps upgrade` and `npm run package` → run from **inside** the app
  package, never from here.
- `npm run test`, `npm run typecheck`, `npm run corpus` → run from **here**.

## Capra pages

You do not have Capra memorized. Before any UI/page work:
1. WebFetch <https://capra.cribl.io/llms.txt>
2. Follow the absolute Page Templates URL from that index (WebFetch it).
3. Follow the absolute URL for the chosen template page.

Do not implement a page from generic React/frontend patterns. If the template is
unclear, ask.

If WebFetch is unavailable, fall back to `curl -fsSL <url>` via Bash for the
same fetches. `node_modules/@capra/{core,theme,icons}/docs/*.md` is a complete
offline mirror, version-matched to what is installed — a fallback, not a
replacement for the live fetch.
