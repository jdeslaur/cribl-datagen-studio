# Datagen Studio

Reconstructs the raw source log a parser was written for, and turns it into a Cribl Datagen sample file.

## Summary

Datagen Studio is a Cribl app for building realistic sample data when you do not have the real thing. It reads a parser definition — the conditions and field regexes a parser matches on — and works backwards to a raw log line that actually satisfies them. It ships with a catalogue of 6,022 parser definitions across 304 vendors, accepts any definition you paste in, and can fire point-in-time attack-chain simulations into a Splunk HEC endpoint on demand.

It helps you populate a Datagen source for a vendor whose logs you cannot get hold of, validate a pipeline or detection against data that matches a real parser's shape, and demonstrate a multi-stage attack across several vendors' telemetry at once.

## What This App Does

* **Primary purpose:** generate raw log events that provably satisfy a given parser's conditions and field regexes, then package them as Datagen sample files.
* **Key capabilities:**
  * Browse and search 6,022 parser definitions across 304 vendors; generate events for any of them and download the sample file plus a notes file explaining what was recovered versus invented.
  * Paste in any parser definition — including an unreleased or proprietary one — and get the log it was built for. Generation runs entirely in the browser, so the definition never leaves your machine.
  * Compose and fire multi-stage attack simulations, with each stage drawn from a different product category so a chain reads as one coherent incident rather than contradictory alerts from two competing vendors.
* **Intended users:**
  * Admin, Platform owner, Builder — and detection engineers who need parser-accurate test data.
* **Works with:**
  * Stream

## When To Use This App

* You need to exercise a pipeline, route, or detection against a vendor's log format but have no access to a real feed of it.
* You are building or reviewing a parser and want a line that demonstrably matches it, to confirm the extraction behaves as intended.
* You want to demonstrate a detection end to end by injecting a time-ordered attack chain spanning email, endpoint, identity, and network telemetry.
* You need a Datagen source populated with hundreds of vendor formats for a lab, demo, or training environment.

## Before You Install

* **Required Cribl product or deployment type:** Cribl Stream (Cribl.Cloud, hybrid, or on-prem). The app is a frontend-only Cribl app and runs anywhere the Apps platform is available.
* **Required permissions or roles:** an admin shares the app with its users in the normal way. The app requests **no** Cribl product API grants — see [Permissions](#permissions).
* **Required external systems or APIs:** none for browsing and generating. Firing an attack scenario needs a reachable Splunk HEC source; see [External API Access](#external-api-access).
* **Required configuration values:** none to browse, generate, and download. A HEC destination is only needed to fire scenarios.
* **Known limits or prerequisites:** the HEC destination domain is fixed at package time, not at install time. See [Known Limitations](#known-limitations).

## Installation

Use Marketplace installation as the default path whenever the app is available there.

### Install From Marketplace or URL

1. Go to **Apps** in your Cribl environment.
2. Choose the Marketplace or import-from-URL option.
3. If the app is available in the Cribl Marketplace, install it directly from there.
4. If the app is distributed as a Marketplace-hosted URL, use the URL to import it.
5. Review the app details and complete installation.

### If The App Is Not Yet In The Cribl Marketplace

1. Go to the app's [GitHub repository](https://github.com/jdeslaur/cribl-datagen-studio).
2. Open the **Releases** section.
3. Download the `.tgz` app package for the version you want.
4. In Cribl, go to **Apps** and choose import from file.
5. Upload the downloaded `.tgz` file.
6. Review the app details and complete installation.

## Configuration

Browsing definitions, generating events, and downloading sample files need **no configuration at all**. Everything below applies only to firing an attack scenario into a live HEC endpoint.

| Setting | Required | Description | Example | Scope |
|---|---|---|---|---|
| HEC base URL | No | Entered in the app's **Attack scenarios** view at fire time. Origin only — the app appends `/services/collector/event` itself. Must match a domain declared in `default/proxies.yml`. | `https://in.example.cribl.cloud:8088` | per-user |
| `hecToken` (KV key) | No | The HEC token. Read server-side at request time by the `headers.inject` expression in `proxies.yml`, so it is never exposed to the browser. Set it in the app's own key-value store. | `00000000-0000-0000-0000-000000000000` | shared |
| HEC domain key in `config/proxies.yml` | No | The literal `host:port` the app is permitted to reach. **Fixed when the app is packaged** — not editable after install. | `in.example.cribl.cloud:8088` | shared |
| Index / Sourcetype overrides | No | Optional per-fire overrides. Left blank, the receiving source's defaults and each event's own detected data type apply. | `main` | per-user |

Guidance:

* Nothing is mandatory for the app's main workflow. If no HEC destination is configured, the **Browse** and **Reverse** views work in full and scenarios can still be generated, edited, previewed, and downloaded — only the **Fire** action is unavailable.
* The HEC token should be stored in the KV store rather than hardcoded into `proxies.yml`, so the packaged artifact carries no credential.
* Settings entered in the UI are per-user and per-session; the HEC domain and token are shared app-wide.

## How To Use

### Typical Workflow

1. Open the app from the **Apps** page.
2. On **Browse corpus**, search for a vendor, product, or data type.
3. Select a parser definition and generate events. Review the generated lines and the accompanying notes, which mark exactly which tokens are safe to overwrite and which substrings must survive for the parser to keep matching.
4. Download the sample file and attach it to a Cribl Datagen source.
5. Optionally, open **Attack scenarios** to compose or fire a time-ordered multi-stage chain.

### First-Run Checklist

* Open **Browse corpus** and confirm the catalogue loads (304 vendors).
* Generate events for any parser and download the sample file plus its notes.
* Paste a parser definition of your own into **Reverse a parser** and confirm it reconstructs a line.
* Only if you intend to fire scenarios: configure a HEC destination, then use **Dry run** to inspect the exact bytes before sending anything.

## Permissions

This app requests **no Cribl product API grants**. `default/policies.yml` declares an empty policy list, and that is the complete picture — an admin reviewing this app at install time is approving no access to Cribl configuration or data.

It runs in `policiesOnly` (Strict) mode, so any undeclared Cribl product API path returns `403` regardless of the signed-in user's own role.

* **Required permissions for core functionality:** none beyond having the app shared with you.
* **Optional permissions for enhanced features:** none.
* **Resources the app reads or writes:** its own app-scoped key-value store, and the external HEC endpoint you configure.
* **If access is denied:** the app degrades rather than failing. A KV store read failure means saved custom scenarios are unavailable; built-in scenarios and all generation still work.

### Cribl API Endpoints Used

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/kvstore/custom-scenarios` | Load custom scenarios the user previously saved. App-scoped; granted automatically. |
| PUT | `/kvstore/custom-scenarios` | Save a custom scenario composed in the app. App-scoped; granted automatically. |

Both are app-scoped paths (`/a/{appId}/kvstore/*`), which the platform grants automatically via the AppUser role when an admin shares the app. Per the platform developer guide they must **not** be redeclared in `policies.yml`, which is why that file is empty.

The parser catalogue is **not** fetched from a Cribl API — it ships inside the app's own static bundle and loads over relative URLs.

## External API Access

### Default Configuration

* `default/proxies.yml` — declares a single external domain: the Splunk HEC host that attack scenarios are fired into. It carries a `headers.inject` expression that attaches the HEC token server-side, and restricts allowed paths to `/services/collector/`. **The shipped value is a placeholder** (`CHANGE-ME.cribl.cloud:8088`) and must be replaced with your own host before the fire action can reach anything.
* `default/policies.yml` — an empty policy list. The app requests no Cribl product API access.

### External Endpoints

* **Splunk HEC** (`/services/collector/event`) — the destination for a fired attack scenario, and the only external endpoint this app contacts. `/event` rather than `/raw` because scenario events are deliberately back-dated across the window before the trigger: `/event` carries an explicit per-event timestamp, whereas `/raw` would let the receiving source stamp arrival time and collapse the whole chain into a single instant.

No other external calls are made. Browsing, generating, and reversing parsers are entirely local to the browser.

## Data And Storage

* **KV keys used:** `custom-scenarios` — custom attack scenarios the user composed and chose to save.
* **Persistence:** only that one key. Generated events, uploaded parser definitions, and downloaded sample files are never persisted anywhere; generation happens in the browser and output goes straight to a download.
* **Sharing:** the KV store is app-scoped, so saved scenarios are visible to users the app is shared with.
* **Browser storage:** none. The app uses no `localStorage`, `sessionStorage`, `IndexedDB`, or cookies.
* **Cleanup on uninstall:** the platform removes the app's KV store with the app.
* **Credentials:** the HEC token is read server-side by the proxy layer and never reaches the browser. The dry-run preview and the downloadable payload both redact it.

## Support

### Community Built

This app is provided as a community contribution. It may be useful for learning, experimentation, or shared workflows, but it does not carry an official support commitment from Cribl. Maintenance and updates depend on the community maintainer.

Reach the maintainer through [GitHub Issues](https://github.com/jdeslaur/cribl-datagen-studio/issues).

## Known Limitations

* **A generated line is not the original line.** A capture group records that something was present, not what it was, so the preimage is infinite. You get a valid member of the matched language. Every generated sample ships with notes drawing that line explicitly.
* **Deliberately conspicuous filler.** Positions a parser skips over entirely — CEF and syslog header slots, text between two anchored keys — cannot be recovered from the definition at all. They come out as a `FILLME` token, and values for keys named only in a condition come out as `placeholder`. Both still satisfy the parser, so the sample is valid before anyone edits it; they are flagged rather than disguised. About 51% of bulk-generated lines carry at least one.
* **The HEC destination domain is fixed at package time.** `proxies.yml` is part of the packaged artifact, so pointing the fire action at your own HEC host requires rebuilding the app from source with your domain in that file. The token can be supplied after install via the KV store, but the domain cannot. Everything except firing works untouched.
* **The HEC wire format has not been validated against a live Cribl instance.** This is why **Dry run** exists and why delivery reports each request separately instead of collapsing to one success flag — a partial delivery is a real outcome. Inspect the exact bytes before firing into anything you care about.
* **Roughly 15% of generated JSON bodies are not well-formed.** These come from definitions whose patterns straddle nested structure in ways key-path inference misreads. The lines still satisfy their conditions.
* **456 definitions (7.6%) yield only one distinct line,** because they pin no field that can vary between samples and carry no timestamp. Harmless for a Datagen source, which replays in a loop, but the variety is not there. One definition yields nothing at all.
* **Multi-line events are flattened.** 364 definitions (6%) describe genuinely multi-line events such as Windows event XML. A Datagen file is line-oriented, so output is flattened to one line per event; a genuinely multi-line sample needs an event breaker in Cribl instead.
* **First load is large.** The main bundle is about 1.28 MB (374 kB gzipped) and the search index adds roughly 840 kB. Full definitions load per vendor on demand.

## Troubleshooting

### The App Opens But Some Features Do Not Work

Possible causes:

* **The catalogue is empty or fails to load** — the app was packaged without the parser corpus exported. Rebuild from source with `CORPUS_DIR` set; see [Development](#development).
* **Saved custom scenarios do not appear** — the app's KV store is unreachable. Built-in scenarios and all generation still work.
* **The Fire button is disabled** — no HEC base URL has been entered. Generation, editing, and download do not require one.

### The App Cannot Connect To An API Or Service

Check:

* The HEC base URL is an origin only, with no `/services/...` path — the app appends the path itself.
* That host exactly matches a domain key in `default/proxies.yml`. The match is on the literal `host:port`.
* The HEC token is set in the KV key the `headers.inject` expression reads.
* The requested path falls under the `/services/collector/` allowlist in `proxies.yml`.
* Use **Dry run** to see the exact request before sending it.

### The App Works Locally But Not In Cribl

Check:

* Outside the platform (`npm run dev`) nothing intercepts `fetch()`, so a direct HEC call is subject to that host's own CORS policy and may fail locally while succeeding once installed. The reverse is also true: a locally supplied token is sent straight from the page, which is why that field is labelled for local testing only and must never hold a production credential.
* The packaged version is the one you think it is — `apps package` increments the version on every run.
* The app was shared with the signed-in user by an admin; app-scoped KV access depends on it.

## Development

```bash
npm install
CORPUS_DIR=/path/to/definitions npm run corpus   # export the catalogue (run once)
npm run dev
npm run test
npm run package
```

* The parser-definition corpus is third-party and **not vendored** — point `CORPUS_DIR` at a local checkout laid out as `<corpus>/<Vendor>/<Product>/Ps/*.md`. Without it, `npm run corpus` fails with instructions rather than exporting an empty catalogue, and packaging refuses to build an app with no definitions in it.
* `npm run test` runs the engine against all 6,022 definitions and asserts the aggregate verification numbers, holding the browser engine to the offline Python implementation's results.
* `npm run package` runs the build and emits a `.tgz` into `build/`, then adds `LICENSE` and `NOTICE` to it.
* Developer and architecture documentation lives in [AGENTS.md](./AGENTS.md), not in this file.

## Project Layout

```text
src/
  App.tsx            three routes: browse, reverse, attack scenarios
  views/             one component per route
  components/        sample results, fire panel, scenario composer
config/
  policies.yml       Cribl API access grants (empty — none requested)
  proxies.yml        external domain declarations (HEC)
public/corpus/       exported parser catalogue (generated, gitignored)
LICENSE
NOTICE
README.md
AGENTS.md
```

The shared pieces live one level up, outside this package: `packages/engine/` is the
generation engine (regex synthesis, verification, entity pinning, built-in attack
chains, transport), `packages/app-kit/` holds the Cribl platform glue (globals, KV
helper, theme bridge, corpus loading), and `tools/` is the offline Python
implementation used for bulk generation. A sibling app, `packages/ueba-baseline/`,
generates the behavioural baseline these attack scenarios are anomalous against,
drawing on the same identity roster.

## Versioning And Releases

* Semantic versioning. `npm run package` increments the patch version on every run; use `-- --minor`, `-- --major`, or `-- --version X.Y.Z` to choose otherwise.
* Tagged GitHub releases carry the `.tgz` for reproducible installs.
* Upgrade notes accompany any release that changes configuration or behaviour. The HEC destination in `proxies.yml` is the one setting that must be re-applied when rebuilding from a new version.

## Contributing

Issues and pull requests are welcome on [GitHub](https://github.com/jdeslaur/cribl-datagen-studio).

* Open an issue describing the behaviour before a large change.
* Engine changes must keep `npm run test` green — it asserts aggregate verification numbers across the whole corpus, so a regression in generation quality fails the suite rather than passing silently.
* UI changes use the Capra design system and must work in both light and dark mode.

## License

This app is licensed under the terms in [LICENSE](./LICENSE).

It derives from a third-party parser-definition corpus that is also Apache-2.0 licensed and is **not redistributed here** — it is read from a local checkout at build time. [NOTICE](./NOTICE) records that dependency and the modifications made, as Apache-2.0 section 4 requires, and travels with every package.

## App Metadata

| Field | Value |
|---|---|
| App Name | Datagen Studio |
| App ID | cribl-datagen-studio |
| Version | 1.0.0 |
| Author | Justin Des Lauriers |
| Support Model | community-built |
| Support Label | Community Built |
| Support Contact | https://github.com/jdeslaur/cribl-datagen-studio/issues |
| License | Apache-2.0 |
| License File | [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0.txt) |
| Product Tags | stream |
| Category | Data generation and testing |
| Audience | admin, platform-owner, builder |
| Availability | preview |
| Requires External Access | yes |
| Repository | https://github.com/jdeslaur/cribl-datagen-studio |
| Documentation | https://github.com/jdeslaur/cribl-datagen-studio/blob/main/AGENTS.md |
| README Schema Version | 1.0 |
