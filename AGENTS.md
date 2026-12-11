# Workspace developer notes

This is the **workspace root**, not an app. It holds the shared generation
engine, the offline Python tooling, the parser corpus, and one or more Cribl
apps built on top of them.

Each app under `packages/` has its **own** `AGENTS.md` and `CLAUDE.md`
containing the platform-managed Cribl App Platform Developer Guide — read the
app's copy before doing platform work in that app, and run
`npx apps upgrade` **from inside the app package**, never from here. This file
is workspace-level and is not managed by that command.

The generic `Cursor_Projects/AGENTS.md` at the workspace parent describes the
**older Cribl Pack model** and is wrong for these apps. Prefer this file and
the per-app managed guides.

## Layout

```text
packages/
  engine/              @cribl-datagen/engine — shared, platform-agnostic
    src/               regex synthesis, verification, entities, scenarios, transport
                       consumed as TypeScript SOURCE; no build step, no dist/
  app-kit/             @cribl-datagen/app-kit — Cribl platform glue
    src/               globals, KV helper, theme bridge, corpus fetching
  datagen-studio/      Cribl app: browse the corpus, reverse a parser, fire scenarios
    config/            policies.yml, proxies.yml
    public/corpus/     synced copy of /corpus (generated, gitignored)
    AGENTS.md          platform-managed guide for this app
  ueba-baseline/       Cribl app: generate a behavioural baseline for the roster
    config/            policies.yml, proxies.yml — both empty, on purpose
    public/corpus/     synced copy of /corpus (generated, gitignored)
    AGENTS.md          platform-managed guide for this app
tools/                 offline Python implementation, for bulk generation
corpus/                canonical exported corpus (generated, gitignored)
samples/               committed example output
scripts/
  sync-corpus.mjs      copies /corpus into each app's public/
  inject-notice.mjs    adds LICENSE + NOTICE to a packaged .tgz
LICENSE, NOTICE        single canonical copies, shared by every app
```

### Commands

```bash
npm install                                      # links workspace packages
CORPUS_DIR=/path/to/definitions npm run corpus    # export + sync (run once)
npm run dev                                       # proxies to datagen-studio
npm run dev:baseline                              # proxies to ueba-baseline
npm run baseline -- --find okta                   # the offline baseline generator
npm run test                                      # engine suites, from the root
npm run typecheck                                 # every package, incl. tests
npm run build                                     # all apps
```

Two things about the root scripts that are easy to break:

- **`dev` and `dev:baseline` end in `--`**
  (`npm run dev --workspace=cribl-datagen-studio --`).
  Without it npm swallows the separator, so a launch config passing
  `-- --port 5473 --strictPort` has `--port` parsed as an *npm* config and
  `5473` handed to vite as a positional. The server then silently starts on the
  wrong port.
- **`test` and `typecheck` run from the root only.** The engine's suites resolve
  the corpus through `packages/engine/src/corpusDir.ts`, which is deliberately
  cwd-independent, so they also work from inside a package — but the root
  tsconfig is the only one that type-checks the test files, because `vitest` is
  a root devDependency and not an app's.

## Which platform these apps are on

Every app here is on the **Cribl Apps platform** (not the older Pack model),
with the **Capra** design system. Concretely that means:

- Globals are `CRIBL_API_URL` and `CRIBL_BASE_PATH` only. **There is no
  `CRIBL_AUTH_TOKEN`** — the platform intercepts `fetch()` and injects auth
  transparently. Never attach an `Authorization` header for a Cribl call.
- `config/proxies.yml` is **domain-keyed** (`host:port` top-level keys) with
  `headers.inject` JS-expression strings — not the Pack model's named proxies
  with a `baseUrl` field.
- Packaging is `apps package`, run from inside an app package.

The full platform guide lives in each app's own `AGENTS.md`
(`packages/*/AGENTS.md`), which `npx apps upgrade` keeps current. Read that
before platform work; the summary above is only an orientation.

### Why apps cannot share state at runtime

An app's KV store is **app-scoped, and cross-app access is rejected** — any
request targeting a different app id fails. So two apps in this workspace
cannot share a roster, a scenario, or any other state through KV at runtime.

That constraint is the reason the workspace is laid out this way: anything two
apps must agree on is shared as **code** in `packages/engine`, where it is one
file compiled into both bundles, rather than as data one app writes and the
other reads. Before adding something to the engine, check it is genuinely
shared reference data and not one app's mutable state.

## Two engines, held to each other

Generation exists twice on purpose:

| | `packages/engine/src/` (TypeScript) | `tools/` (Python) |
|---|---|---|
| Runs in | the browser | offline CLI |
| Used for | the app itself; interactive, one parser at a time | bulk work — produced the 304 pre-generated vendor files |
| Entity pinning | yes (`entities.ts`) | **no** |
| Full corpus | ~8s | ~78s |

`packages/engine/src/corpus.test.ts` runs all 6,022 definitions and asserts the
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
`i` flag (`packages/engine/src/regexDialect.ts`), which is slightly broader than the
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

### The corpus exists in two places, and the distinction matters

| Path | What it is |
|---|---|
| `/corpus/` | The **canonical** export. Written once by the Python exporter. What Node-side code reads — the test suites, and any bulk CLI. |
| `packages/*/public/corpus/` | A **copy** per app, made by `scripts/sync-corpus.mjs`, for the browser to fetch over HTTP. |

Exporting per-app would mean running the exporter once per app over the same
~68 MB input for byte-identical output, so it runs once and the result is
copied. `npm run corpus` does both steps; `npm run corpus:sync` re-copies an
existing export without re-running Python.

Node code must resolve the canonical path through
`packages/engine/src/corpusDir.ts`, never by joining onto `process.cwd()`.
Five test suites originally hardcoded `join(process.cwd(), 'public', 'corpus')`,
and every one of them broke silently the moment the apps moved under
`packages/`. `corpusDir()` is resolved from its own file location, so it is
correct from any working directory, and `CORPUS_JSON_DIR` overrides it.

Everything under `/corpus/`, `packages/*/public/corpus/`, `dist/`, `build/`,
`datagen/` and `vendor-data/` is generated or third-party and is gitignored.
Note that the two corpus ignore patterns contain a slash and so are anchored —
a bare `public/corpus/` stopped matching once the apps moved.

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

3. **Semantic substitution** (`tools/field_values.py`, `packages/engine/src/fieldValues.ts`).
   Each `({name}inner)` group's name is looked up for an ordered list of
   candidate values; the first that `fullmatch`es `inner` wins and is spliced in
   as an escaped literal. This is why `({user}Root)` yields `Root` while
   `({user}[^"]{1,2000})` yields a realistic username — correctness is enforced
   either way. Nested groups are handled **outermost-first, right-to-left**;
   replacing an inner group first invalidates its parent's offsets.

4. **Structural generation** (`tools/log_synth.py`, `packages/engine/src/synth.ts`). The
   remaining regex is walked as an AST — `sre_parse` in Python,
   `@eslint-community/regexpp` in TS — emitting one concrete character per node,
   so literal keys, delimiters and quantifiers come out verbatim. Optional
   whitespace is decided from the threaded `tail` character rather than a
   context-free guess: a space after `:` reads like real JSON, a space before a
   closing quote does not.

5. **Two assembly strategies, ranked** (`tools/reverse_log.py`,
   `packages/engine/src/generate.ts`). Both are built for every parser and the
   better-verifying one wins:

   - *Flat concatenation.* Fragments bucketed by anchor key (so eight regexes
     probing one JSON key don't become eight duplicate members), joined per
     detected wire format. Best for CEF, key=value and syslog.
   - *Tree assembly* (`tools/json_tree.py`, `packages/engine/src/jsonTree.ts`). A key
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
`packages/engine/src/transport.ts`; the shape most likely to need correcting is isolated
behind that one boundary.

### Stack planning

`planStack()` runs **before** generation and picks one product per category, so
a chain cannot draw endpoint events from two competing vendors — the exact tell
the whole design exists to prevent. A greedy per-step choice did exactly that.
Category tie-breaks go by corpus `nParsers`, not alphabetically; alphabetical
order filled stacks with obscure A-named vendors.

### Entity pinning

`packages/engine/src/entities.ts` maps roles (`actor`, `actorEmail`, `target`, `host`,
`srcIp`, `uri`, `process`, `file`, …) onto the many CIM-ish field names each can
appear under, with a reverse index. A pinned value is a **preferred candidate**,
still gated by `fullmatch` against the field's own regex — so pinning can never
fabricate a line that the parser would reject. `entityReport()` reports landed,
rejected **and unapplied** separately; "not applied" must never read as
"applied".

The `uri` role exists because exploit payloads were never reaching the wire:
varying `file` did nothing for web parsers, which capture `url`/`uri`.

### Agent swarm test case

`AGENT_SWARM` in `packages/engine/src/scenarios.ts` is a deliberately different *shape* — the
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

**Package from inside an app package**, not the workspace root
(`cd packages/datagen-studio && npm run package`). `apps package` runs
`npm run build` in its own cwd, so the root has nothing to package.

- An app's `package` script is **`apps package` alone**, with the notice
  injection in a separate `postpackage` script that npm runs automatically.
  They must not be chained with `&&`: `npm run package -- <flag>` appends to
  the end of the whole script string, so chaining sent the documented
  `--version` / `--minor` / `--major` flags to `inject-notice.mjs` instead of
  to `apps package`. The first attempt at the 1.0.0 release produced 0.1.4
  because of exactly this.
- `scripts/inject-notice.mjs` is shared by every app. It takes the archive from
  the invoking app's `build/` (via `process.cwd()`, which npm sets for
  `postpackage`) and `LICENSE`/`NOTICE` from the **workspace root**, which holds
  the single canonical copies. The packer does **not** include either file, so
  the script re-opens the produced `.tgz` and adds them at its root, preserving
  the `./`-prefixed entry convention the packer uses. Apache-2.0 section 4(d)
  requires `NOTICE` travel with the distribution.
- `apps package` **increments the version on every run** — patch by default.
  Use `-- --minor`, `-- --major` or `-- --version X.Y.Z` to choose. Pass
  `--version` explicitly when packaging just to verify something builds,
  otherwise a throwaway check bumps the shipped version.
- `cribl.createAppScriptVersion` in `package.json` is the **migration cursor**
  for `apps upgrade`, and it is forward-only. Do not hand-set it to the current
  spec version: that makes every migration look already-applied and they
  silently no-op. This happened — the cursor was stamped at the ceiling during a
  hand-migration, which is why `config/policies.yml` was missing for a while.
  Let `apps upgrade` own that field.
- `datagen-studio` is **frontend-only**: no `config/backend.yml`, no `backend/`,
  no `tsconfig.backend.json`, no `config/schedules.yml`. `apps upgrade` will
  backfill all four (they are purely additive); remove them again unless a
  backend is genuinely wanted. Keep the `apps build` step in the build script —
  it is a no-op without a manifest.
- `datagen-studio`'s `config/policies.yml` is **empty on purpose** and should
  stay that way unless a Cribl product API call is actually added. Note that
  `apps upgrade`'s backfill grants `/system/info` for the sample endpoint it
  also adds, so an unreviewed upgrade inflates the permissions an admin has to
  approve at install time.
- A `logo.png` at an **app package's** root (≤ 350×350, ≤ 2 MiB) is picked up by
  the packer. Neither app has one, so the default App icon shows.
- `apps upgrade` runs **inside an app package**. Running it at the workspace
  root would find no `cribl` field and manage the wrong `AGENTS.md`.

## The UEBA baseline app

`packages/ueba-baseline` generates the **normalized behavioural baseline** the
attack scenarios in `datagen-studio` are anomalous *relative to*. It is a
sibling app on the same engine, not a Datagen Studio 2.0: a baseline wants its
own release cadence and, eventually, a backend plus a schedule, and adding
those to Datagen Studio would change the install-time permission surface for
everyone who already installed 1.0.0.

### Why the variance is structured, not random

Both variation mechanisms in the attack path are **strictly deterministic by
design** — `scenarioClocks()` spaces events exactly, `variedValue()` is
`pool[k % pool.length]` round-robin. That regularity *is* the swarm detection
signal. A baseline needs the opposite, and the opposite is not randomization.

`packages/engine/src/baseline.ts` layers six properties, each of which a UEBA
product actually profiles:

| Layer | What it produces |
|---|---|
| Diurnal curve | Gaussian bump across the working day with a lunch dip, `NIGHT_FLOOR = 0.03`. Smooth, because a hard on/off at 09:00 is itself a tell. |
| Weekly curve | Weekends at 10% of a weekday, 55% for a weekend worker. Not zero — a flatly empty weekend makes any weekend event maximally anomalous. |
| Session clustering | Non-homogeneous Poisson session starts from the intensity curve, log-normal gaps inside a session. This is what puts the gap CV above 1. |
| Stable preferences | Zipf-weighted host and app choice per identity, so the first host is "their machine". |
| Long-tailed volume | A handful of service-adjacent accounts far above typical, so a detection has something to normalize against. |
| Rare-but-legitimate tail | ~2% of sessions off-hours, on an unfamiliar internal host, or from a foreign subnet. |

**The coefficient of variation of inter-arrival gaps is the statistic that
separates the two.** `baseline.test.ts` asserts it explicitly against
`scenarioClocks()` — the attack path's CV is under 0.01, the baseline's is more
than 50× that. If a change flattens the curve or regularizes the gaps, that
test fails rather than the output quietly becoming metronomic.

The rare tail is load-bearing, not decoration. A baseline with no natural
variance is worse than one with too much: the model gets no false-positive
tolerance to calibrate, every anomaly scores maximum, and a reviewer cannot
tell real signal from a model that alarms on everything.

### The roster is code, and that is the whole point

`packages/engine/src/roster.ts` is the shared contract. If an attack draws
identities the baseline never established, every detection is trivially "first
time seen" and demonstrates nothing about UEBA. Because app KV stores are
app-scoped and cross-app reads are rejected (see **Why apps cannot share state
at runtime**), compiling one file into both bundles is the *only* way the two
apps can agree.

It is **append-mostly**. Each identity's stream is seeded from `${seed}:${user}`
rather than from one shared generator, so appending an identity leaves every
other identity's output byte-identical. Editing or reordering existing entries
does not — it changes what a given seed reproduces.

One subtlety worth not re-breaking: a host's address comes from the canonical
`HOST_SUBNET` map, not from the acting identity's subnet. Several hosts are
shared (`bld-ci-02` appears under three identities in three subnets), and
deriving the address from whoever is logged in gave one machine three
addresses. That is not untidy, it is destructive: a source address that moves
per user destroys the host-to-address association a UEBA model would learn, and
makes ordinary shared-infrastructure access look like travel. A test pins it.

### Where generation runs

Bulk generation does **not** belong in the browser, and the app is built around
that split:

- `scripts/emit-baseline.ts` (`npm run baseline`) is the full-size artifact.
  Node, over the **TS** engine — the entity model and roster only exist there,
  and porting them to Python would widen the parity contract `corpus.test.ts`
  pins.
- The app plans the whole window (cheap — timing arithmetic) and reports true
  statistics for it, but **renders** only a bounded sample, capped at 4,000
  lines. `buildLine` runs four generation policies per event at roughly 2 ms,
  so a default 14-day run is ~17.5k events and well over half a minute of
  blocking work. The render loop yields to the event loop every 100 events so
  the progress bar paints, and a `runId` ref makes a stale async render bail
  rather than writing results for a configuration the user has already changed.

When the plan exceeds the cap, `thinBySession()` keeps every *k*-th **session**
whole rather than every *k*-th event. Thinning by event would shred the
clustering that is the entire point; thinning by session keeps each surviving
burst intact and still spreads the sample across the window.

### Config and UI notes

- **Both `config/policies.yml` and `config/proxies.yml` are empty**, with the
  reasoning in comments. The app calls no Cribl product API and makes no
  external request, so an admin installing it approves nothing. Do not declare
  the sibling's HEC host here — an unused declaration still reads as egress
  this app can perform.
- No KV usage, so nothing to grant and nothing to clean up on uninstall.
- The UI follows Capra's **Setup Config** page template: `PageHeader` with its
  built-in `TabNav`, and main content on a 12-column grid where modules are
  positioned by `grid-column: span N` (`.col-full` / `.col-half` / `.col-third`
  in `app.css`), collapsing to full width below 900px.
- Capra API facts that cost time to rediscover: there is no `SearchField`
  (use `TextField`); `Text` has no `caption` variant (`body-xs-normal` plus
  `color="secondary"`); `Button` takes `disabled`, not `isDisabled`, and its
  `children` must be a single string, so an interpolated label needs a template
  literal rather than mixed JSX children; `TextField` has no `isInvalid` /
  `errorMessage` — signal invalidity with `appearance="danger"` and swap the
  `helperText`; `Badge` is a counter/dot, so a text chip is `Tag`.
- A fixed-date mode is deliberately CLI-only (`--until`). The app's window
  always ends "now", which is what a Datagen source wants.
