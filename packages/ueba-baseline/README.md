# UEBA Baseline

Generates a learnable behavioural baseline for a set of credentials, so an attack simulation is anomalous relative to a real profile rather than relative to nothing.

## Summary

A behavioural detection only means something against a baseline. Fire an attack chain into an empty index and every event is "first time seen" — the detection appears to work, and has demonstrated nothing. UEBA Baseline produces the other half: weeks of ordinary, boring activity for a fixed roster of 24 credentials, rendered as real log lines for a parser you choose, so a UEBA or anomaly-detection model has an actual profile to learn before anything unusual happens.

The activity is not randomized. It is **structured** variance — stable per-identity host and application preferences, a smooth diurnal curve with a lunch dip, weekday/weekend shape, session-clustered inter-arrival times, long-tailed per-identity volume, and a small rare-but-legitimate tail — all driven from a seed, so the same configuration reproduces the same baseline exactly.

## What This App Does

* **Primary purpose:** produce a believable, learnable baseline of normal credential behaviour as Cribl Datagen sample data.
* **Key capabilities:**
  * Plan a baseline across a window of up to 90 days for 24 identities, and read the descriptive statistics of what was actually produced — event and session counts, share inside working hours, gap variability, and the size and composition of the rare tail.
  * Render that baseline into any of 6,022 parser definitions across 304 vendors, with the acting identity pinned into the fields the parser actually captures — and a per-role report of where the pin landed, where a field regex refused it, and where the parser has no field for it at all.
  * Inspect a highlighted sample, including the rare-but-legitimate events, and download it as a Datagen sample file.
  * Review the identity roster the baseline is built from — the same roster the companion Datagen Studio app draws attack identities from.
* **Intended users:**
  * Admin, Platform owner, Builder — and detection engineers calibrating behavioural analytics.
* **Works with:**
  * Stream

## When To Use This App

* You are demonstrating or evaluating a UEBA, anomaly-detection, or risk-scoring capability and need a population of normal behaviour for it to learn.
* You are tuning a behavioural detection and need a measured false-positive surface — legitimate off-hours access, an unfamiliar host, a foreign subnet — rather than a baseline so clean that every anomaly scores maximum.
* You are firing attack scenarios from Datagen Studio and want them to be anomalous against a profile the same identities established, instead of appearing out of an empty index.
* You need a Datagen source populated with weeks of plausible identity telemetry for a lab, demo, or training environment.

## Before You Install

* **Required Cribl product or deployment type:** Cribl Stream (Cribl.Cloud, hybrid, or on-prem). The app is a frontend-only Cribl app and runs anywhere the Apps platform is available.
* **Required permissions or roles:** an admin shares the app with its users in the normal way. The app requests **no** Cribl product API grants — see [Permissions](#permissions).
* **Required external systems or APIs:** none. The app makes no external calls at all.
* **Required configuration values:** none. It works fully on first open.
* **Known limits or prerequisites:** the app plans the whole window but renders a bounded sample; a full-size multi-week artifact comes from the command line. See [Known Limitations](#known-limitations).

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
3. Download the `cribl-ueba-baseline` `.tgz` app package for the version you want.
4. In Cribl, go to **Apps** and choose import from file.
5. Upload the downloaded `.tgz` file.
6. Review the app details and complete installation.

## Configuration

This app needs **no configuration**. It declares no external domains and no Cribl API grants, and every setting is entered in the UI at generation time.

| Setting | Required | Description | Example | Scope |
|---|---|---|---|---|
| Seed | Yes (defaulted) | Any string. The same seed reproduces the same baseline exactly. Each identity is seeded from `seed:user` independently, so adding or removing an identity never shifts anyone else's behaviour. | `baseline` | per-user |
| Window (days) | Yes (defaulted) | Length of the baseline, ending now. 1–90. | `14` | per-user |
| Events per working day | Yes (defaulted) | Mean for a typical identity. Weekend suppression is applied by the weekly curve, so this stays a per-*working*-day figure rather than drifting with window length. | `40` | per-user |
| Rare tail (%) | Yes (defaulted) | Share of sessions drawn from the rare-but-legitimate tail: off-hours access, an unfamiliar but internal host, a foreign subnet. | `2` | per-user |
| Lines to render | Yes (defaulted) | Size of the preview and download. Capped at 4,000. | `500` | per-user |
| Parser | Yes | The parser definition whose log format the baseline is written in. | `json-okta-app-login` | per-user |

Guidance:

* The rare tail is load-bearing, not decoration. With no legitimate anomalies, a model gets no false-positive rate to calibrate against, every unusual event scores maximum, and a reviewer cannot distinguish real signal from a detection that alarms on everything. 2% is a reasonable starting point.
* Raising **Events per working day** raises the plan size linearly. The statistics always describe the whole plan; **Lines to render** only bounds what is rendered, previewed, and downloaded.

## How To Use

### Typical Workflow

1. Open the app from the **Apps** page.
2. On **Generate baseline**, set the seed and the window. Leave the defaults for a first run.
3. Search the parser catalogue and select the parser whose format you want the baseline in. The same vendor you intend to fire attack scenarios at is usually the right choice.
4. Select **Generate baseline**. Read the **Planned window** statistics — particularly gap variability, which should be comfortably above 1.
5. Review the **Rendering** panel: conditions satisfied should be 100%, and the per-role pinning table shows whether the acting identity actually reached the fields this parser captures.
6. Download the sample file and attach it to a Cribl Datagen source. Let it run long enough for your detection to build a profile.
7. Only then fire an attack scenario — from Datagen Studio, using the same roster — and the anomaly is measured against a real baseline.

### First-Run Checklist

* Open **Generate baseline** and confirm the parser catalogue loads.
* Generate with the defaults and confirm **Gap variability (CV)** is above 1. A value near zero would mean evenly-spaced output, which is the one shape a baseline must not have.
* Confirm **Conditions satisfied** is 100% for your chosen parser; if it is not, pick a different parser for the same vendor.
* Open **Identity roster** and confirm the 24 identities are the ones your attack scenarios will target.

## Permissions

This app requests **no Cribl product API grants**. `default/policies.yml` declares an empty policy list, and that is the complete picture — an admin reviewing this app at install time is approving no access to Cribl configuration or data, and no external network egress.

It runs in `policiesOnly` (Strict) mode, so any undeclared Cribl product API path returns `403` regardless of the signed-in user's own role.

* **Required permissions for core functionality:** none beyond having the app shared with you.
* **Optional permissions for enhanced features:** none.
* **Resources the app reads or writes:** nothing outside its own static bundle. Generation is entirely local to the browser and output goes straight to a download.
* **If access is denied:** not applicable — the app makes no authorized calls.

### Cribl API Endpoints Used

None. The app calls no Cribl product API.

The parser catalogue is **not** fetched from a Cribl API — it ships inside the app's own static bundle and loads over relative URLs.

## External API Access

### Default Configuration

* `default/proxies.yml` — declares **no** external domains. The file ships with only comments explaining why, and the shape to use if a future version does need egress.
* `default/policies.yml` — an empty policy list. The app requests no Cribl product API access.

### External Endpoints

None. This app generates and hands back a file; it never delivers events itself. The companion Datagen Studio app is the one that fires into a Splunk HEC source, and declares that host in its own `proxies.yml`.

## Data And Storage

* **KV keys used:** none.
* **Persistence:** none. The configuration lives in the page for the session; generated events and the downloaded file are never persisted anywhere.
* **Sharing:** not applicable.
* **Browser storage:** none. The app uses no `localStorage`, `sessionStorage`, `IndexedDB`, or cookies.
* **Cleanup on uninstall:** nothing to clean up.
* **Credentials:** the app handles none.
* **Synthetic data only:** the roster is fictional. Every identity, host, address, and email address is synthetic, and the email domain is `corp.example.com`, reserved for documentation use.

## Support

### Community Built

This app is provided as a community contribution. It may be useful for learning, experimentation, or shared workflows, but it does not carry an official support commitment from Cribl. Maintenance and updates depend on the community maintainer.

Reach the maintainer through [GitHub Issues](https://github.com/jdeslaur/cribl-datagen-studio/issues).

## Known Limitations

* **The browser renders a bounded sample, not the full artifact.** Planning a baseline is cheap arithmetic, so the statistics cover every planned event. *Rendering* each event into a vendor log line runs four generation policies and takes roughly 2 ms, so a 14-day baseline at 40 events/day is over 17,000 events and well past half a minute of blocking work — not a job for a sandboxed iframe. The render is capped at 4,000 lines, and the full-size artifact comes from `npm run baseline` on the command line.
* **A thinned sample drops whole sessions, not individual events.** When the plan exceeds the render cap, every *k*-th session is kept intact rather than every *k*-th event. That preserves the clustering inside each surviving burst and keeps the sample spread across the window, but it does mean the downloaded file has fewer identities active in any given hour than the plan describes.
* **The roster is fixed in code.** 24 identities, not editable in the app. This is deliberate: an app's key-value store is app-scoped and cross-app reads are rejected, so sharing the roster as compiled code is the only way this app and Datagen Studio can agree on who the identities are. Changing it means rebuilding from source.
* **Daylight saving is not modelled.** Each identity carries a fixed UTC offset rather than an IANA time zone, so a window spanning a DST boundary will not shift with it.
* **Timestamps are relative to generation time.** The window always ends "now". There is no fixed-date mode in the UI; the command line accepts `--until`.
* **A generated line is not an original line.** As in Datagen Studio, a parser definition records that something was present, not what it was. Lines satisfy the parser's conditions; positions the parser never captures come out as conspicuous `FILLME` or `placeholder` tokens rather than being disguised.
* **Identity pinning is best-effort by design.** A pinned value is a *preferred* candidate, still gated by the field's own regex, so it can never fabricate a line the parser would reject. Where a parser has no field for an entity role, the role is reported as "never captured by this parser" — which is not the same as a failure, and is deliberately not collapsed into one.
* **Not every parser is a good target.** Roughly 15% of generated JSON bodies are not well-formed, and 456 definitions yield only one distinct line. The per-run statistics make a weak choice visible rather than hiding it; pick a different parser for the same vendor.
* **First load is large.** The main bundle plus the search index run to a few megabytes. Full definitions load per vendor on demand.

## Troubleshooting

### The App Opens But Some Features Do Not Work

Possible causes:

* **The catalogue fails to load** — the app was packaged without the parser corpus exported. Rebuild from source with `CORPUS_DIR` set; see [Development](#development).
* **The Generate button stays disabled** — no parser is selected, or the seed field is empty. Both are required.
* **Generation appears to hang** — a large window with a high events-per-day and a 4,000-line render cap is several seconds of work. The progress bar advances in chunks because the render yields to the browser between them.

### Statistics Do Not Look Like A Baseline

Check:

* **Gap variability (CV) near zero** means evenly-spaced events. That should not happen with the shipped model; if it does, the window is probably too short for sessions to form — raise it.
* **Inside working hours well below 80%** usually means a very long window at a very low events-per-day, where the rare tail is a large share of a small total.
* **Conditions satisfied below 100%** is a property of the chosen parser, not of the baseline. Try another definition for the same vendor.

### The App Works Locally But Not In Cribl

Check:

* The app is frontend-only and makes no API calls, so there is very little that can differ. If the page is blank, confirm the packaged version includes `static/corpus/`.
* The packaged version is the one you think it is — `apps package` increments the version on every run.

## Development

```bash
npm install
CORPUS_DIR=/path/to/definitions npm run corpus   # export the catalogue (run once)
npm run dev:baseline                              # this app, on :5474
npm run test                                      # engine suites, from the workspace root
npm run baseline -- --parser json-okta-app-login --days 14   # full-size artifact
cd packages/ueba-baseline && npm run package
```

* This app lives in a workspace alongside Datagen Studio. The generation engine, the identity roster, and the baseline model are shared packages (`packages/engine`), consumed as TypeScript source and compiled into both apps.
* The parser-definition corpus is third-party and **not vendored** — point `CORPUS_DIR` at a local checkout laid out as `<corpus>/<Vendor>/<Product>/Ps/*.md`.
* `npm run test` includes 24 tests covering the baseline model specifically: reproducibility from a seed, per-identity independence, session clustering measured against the attack generator's exact spacing, stable host-to-address mapping, work-hours concentration, timezone correctness, weekend suppression, the night floor, the lunch dip, long-tailed volume, and the bounds of the rare tail.
* `npm run package` must run from **inside** this package. It emits a `.tgz` into `build/`, then adds `LICENSE` and `NOTICE` to it.
* Developer and architecture documentation lives in the workspace [AGENTS.md](https://github.com/jdeslaur/cribl-datagen-studio/blob/main/AGENTS.md), not in this file.

## Project Layout

```text
src/
  App.tsx            two routes: generate baseline, identity roster
  views/             one component per route
  app.css            layout only, on Capra's 12-column Setup Config grid
config/
  policies.yml       Cribl API access grants (empty — none requested)
  proxies.yml        external domain declarations (empty — no egress)
public/corpus/       exported parser catalogue (generated, gitignored)
LICENSE
NOTICE
README.md
AGENTS.md
```

The shared pieces live one level up, outside this package: `packages/engine/src/roster.ts` (the identity roster), `packages/engine/src/baseline.ts` (the behavioural model), `packages/engine/src/random.ts` (seeded distributions), and `scripts/emit-baseline.ts` (the command-line generator).

## Versioning And Releases

* Semantic versioning, independent of Datagen Studio's. The two apps ship as separate packages from one repository and upgrade separately.
* `npm run package` increments the patch version on every run; use `-- --minor`, `-- --major`, or `-- --version X.Y.Z` to choose otherwise.
* Tagged GitHub releases carry the `.tgz` for reproducible installs.

## Contributing

Issues and pull requests are welcome on [GitHub](https://github.com/jdeslaur/cribl-datagen-studio).

* Open an issue describing the behaviour before a large change.
* Roster changes are append-mostly. Each identity is seeded independently, so appending one leaves every other identity's output unchanged — reordering or editing existing entries does not, and changes what a given seed reproduces.
* Baseline-model changes must keep `npm run test` green. The suite asserts the statistical properties, not just that the code runs, so flattening the diurnal curve or regularizing the gaps fails the tests rather than passing silently.
* UI changes use the Capra design system and must work in both light and dark mode.

## License

This app is licensed under the terms in [LICENSE](./LICENSE).

It derives from a third-party parser-definition corpus that is also Apache-2.0 licensed and is **not redistributed here** — it is read from a local checkout at build time. [NOTICE](./NOTICE) records that dependency and the modifications made, as Apache-2.0 section 4 requires, and travels with every package.

## App Metadata

| Field | Value |
|---|---|
| App Name | UEBA Baseline |
| App ID | cribl-ueba-baseline |
| Version | 0.1.0 |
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
| Requires External Access | no |
| Repository | https://github.com/jdeslaur/cribl-datagen-studio |
| Documentation | https://github.com/jdeslaur/cribl-datagen-studio/blob/main/AGENTS.md |
| README Schema Version | 1.0 |
