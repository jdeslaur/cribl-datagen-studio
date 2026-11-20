# Datagen Studio — a Cribl pack

Reverse-engineers the source log a parser definition was written for, and emits
Cribl datagen sample files. Runs **entirely client-side**: the generation engine
is TypeScript in the browser, so an unreleased or proprietary parser can be
pasted in without leaving the machine.

## Bootstrapping a clone

The parser-definition corpus is third-party and **not vendored** — it is ~68 MB
and carries its own `.git`, which would become a broken gitlink. Point
`CORPUS_DIR` at a checkout instead:

```bash
npm install
CORPUS_DIR=/path/to/DataSources npm run corpus
npm run build
```

`CORPUS_DIR` must be a directory laid out as `<corpus>/<Vendor>/<Product>/Ps/*.md`.
If a checkout happens to sit at `./vendor-data/Content-Doc/DataSources` it is
picked up automatically. Without it, `npm run corpus` fails with instructions
rather than exporting an empty catalogue, and `npm run package` refuses to build
a pack with no definitions in it.

Everything under `public/corpus/`, `dist/`, `datagen/` and `vendor-data/` is
generated or third-party and is gitignored; the committed source is ~330 KB.

## The pack

```bash
npm install
CORPUS_DIR=… npm run corpus   # export definitions to public/corpus/ (run once)
npm run dev        # local development
npm run test       # engine parity check against the Python baseline
npm run build
npm run package    # -> cribl-datagen-studio-0.1.0.tgz  (0.8 MB)
```

The tarball has the layout the platform expects — `package.json`, `static/`
(the built SPA plus the corpus chunks), `default/` (`proxies.yml`). `base: './'`
so assets resolve under whatever path the pack is served from.

`config/proxies.yml` is deliberately empty: nothing here calls an upstream API,
so no credentials ever reach the browser. `src/cribl.ts` holds the canonical
`CRIBL_API_URL` / `CRIBL_AUTH_TOKEN` getters for when that changes.

### Two views

- **Browse corpus** — search 6,022 definitions across 304 vendors, generate
  events, download the datagen file and its `NOTES.md`.
- **Reverse a parser** — paste any definition and get the log it was built for.

The search index (~840 KB) loads up front; full definitions load per vendor on
demand (~6.8 MB total, cached for the session).

### Engine parity

`src/engine/` is a port of the Python implementation in `tools/`. The port is
held to the Python numbers by `src/engine/corpus.test.ts`, which runs all 6,022
definitions and asserts the aggregate:

| Metric | Python | TypeScript |
|---|---|---|
| Conditions satisfied | 98.5% | 98.49% |
| Mean field coverage | 89.9% | 89.94% |
| Median field coverage | 100% | 100% |
| Parsers at 100% coverage | 55.6% | 55.58% |
| JSON well-formed | 85.0% | 85.00% |
| Hard errors | 0 | 0 |

The browser engine runs the full corpus in ~8s, against ~78s for Python.

One dialect difference is worth knowing: these are Python/Java-flavoured
patterns, and JS rejects inline `(?i)` outright. It is hoisted to a whole-regex
`i` flag (`src/engine/regexDialect.ts`), which is slightly broader than the
original. The direction is safe — a looser match can satisfy more field regexes
but can never fabricate structure.

## The offline generator

`tools/` keeps the Python implementation for bulk work — it produced the 304
pre-generated vendor files in `datagen/`. Everything below documents it.

---


Reconstructs plausible raw log lines from a corpus of upstream parser
definitions, verifies
each line against the parser's own constraints, and emits Cribl datagen sample
files.

## Naming normalization

Upstream product naming is rewritten out of every config string as it is read
(`parser_config.scrub`), so nothing downstream — generated events, notes,
filenames, vendor labels — carries it:

| Upstream | Rewritten |
|---|---|
| collector metadata prefixes | `collector_host=`, `collector_time=`, … |
| vendor / product / `Lms` names | `UEBA`, `UEBA Advanced Analytics` |

The rewrite is applied to the **field patterns as well as the values they
match**, which is why it costs nothing: a pattern anchored on `collector_host=`
matches a line containing `collector_host=`. Verified identical before and
after — 98.5% conditions, 89.9% mean coverage, 85.0% well-formed JSON.

Two notes on scope:

- `vendor-data/` is a read-only cache of the upstream corpus and is **not**
  modified. It is normalized on read instead, so the cache stays re-cloneable
  and results stay reproducible against upstream. When the corpus is bundled
  into a pack, bundle the normalized form.
- The upstream corpus is Apache-2.0. Section 4 requires retaining attribution
  notices when redistributing a derivative work, so if this pack is
  **distributed outside your organization**, add a `NOTICE` file. Internal use
  does not trigger that clause.

## Quick start — pick a parser, get a sample file

Find the parser you want (searches name, vendor, product and data type):

```bash
python3 -I -W ignore::DeprecationWarning tools/make_sample.py --find cloudtrail
```

Generate ten events for it:

```bash
python3 -I -W ignore::DeprecationWarning tools/make_sample.py --parser abnormal-dlp-email-alert --out samples
```

That writes two files:

| File | Contents |
|---|---|
| `samples/<parser>.log` or `.json` | the datagen file — raw events, one per line, no wrapper object |
| `samples/<parser>.NOTES.md` | what was recovered vs. invented, and exactly what to hand-edit |

Everything the parser pins is reproduced verbatim — delimiters, JSON keys and
nesting, and literal values from `Conditions`. Everything inside a capture group
had to be invented, because that is precisely the information a capture group
discards. The notes draw that line explicitly, so whoever finishes the sample
knows which tokens are safe to overwrite and which substrings must survive
untouched or the parser stops matching.

Synthetic tokens are deliberately conspicuous rather than plausible:

| Token | Meaning |
|---|---|
| `<FILLME>` | a position the parser skips over (CEF/LEEF header slots, text between two anchored keys). No tool can recover it. |
| `"placeholder"` | a key named only in `Conditions` — the key is real and must stay, the value was never revealed. |

Both still satisfy the parser's patterns, so the sample stays valid before
anyone touches it.

The filler token is **self-delimiting**. Required filler often sits flush
against a literal or a real captured value — `[^"]{1,2000}?({user}...)` leaves
no room for a separator, and none can be invented because the character class
may forbid it. So the token carries its own boundary, in whatever form the
surrounding class permits: `<FILLME>`, `[FILLME]`, `_FILLME_`, `-FILLME-`,
`.FILLME.`, falling back to bare `FILLME` only when no punctuation is legal
(2 occurrences in the entire corpus). Across all 6,022 parsers, **zero filler
tokens end up ambiguous about where they start and stop.**

## Other entry points

```bash
# every vendor at once, into datagen/ (plus _index.tsv catalogue)
python3 -I -W ignore::DeprecationWarning tools/emit_datagen.py --corpus vendor-data/Content-Doc/DataSources --out datagen --samples 10

# inspect one parser's reconstruction and verification in detail
python3 -I -W ignore::DeprecationWarning tools/reverse_log.py <path-to-pC_x.md> -v

# verification stats across all 6,022 parsers
python3 -I -W ignore::DeprecationWarning tools/reverse_log.py --corpus vendor-data/Content-Doc/DataSources
```

## Bulk datagen output

`emit_datagen.py` does the whole corpus at once, one file per vendor. A datagen
file is sample data in the source's own native format — there is no JSON
envelope — so lines are written raw, one event per line, with the extension
following the format detected from the parser:

| Extension | When |
|---|---|
| `.json` | every line is a complete JSON document (NDJSON) |
| `.log` | CEF, LEEF, key=value, syslog, or JSON behind a prefix |

A vendor whose parsers disagree on format gets `.log`, which replays correctly
either way. `datagen/_index.tsv` records which parser produced which lines
along with its sample count, detected format, field coverage and status, so a
weak sample set is visible rather than buried in a 300-file dump.

Sample sets only contain lines that satisfy every condition and are not
malformed JSON. If a parser cannot produce ten distinct passing lines, fewer are
written rather than padding with duplicates.

### Emission results

| | |
|---|---|
| Vendor files written | **304** (303 `.log`, 1 `.json`) + `_index.tsv` |
| Total sample lines | **55,717** (~24 MB) |
| Parsers with a full set of 10 | 5,472 (**90.9%**) |
| Parsers all-conditions-clean | 5,929 (**98.5%**) |
| Parsers yielding only 1 line | 456 (**7.6%**) |
| Parsers yielding nothing | 1 |

How much hand-finishing the output needs, per event line:

| | |
|---|---|
| Usable as-is, nothing flagged | 25,000 (**44.8%**) |
| Contains a `FILLME` token | 28,462 (**51.0%**) |
| Contains `"placeholder"` | 2,978 (**5.3%**) |
| Filler with ambiguous bounds | **0** |

Physical line count equals event count exactly (55,796), so every line is one
complete event.

**The 456 single-line parsers** have no field whose value can vary between
samples — their only captures are fixed literals (`({outcome}true)`) and they
carry no timestamp — so all ten variants render identically and deduplication
collapses them to one. Harmless for a datagen, which replays in a loop, but
worth knowing the variety isn't there. The one parser yielding nothing is
`symantec-security-alert-french`.

Only one vendor gets `.json`: the extension is only used when *every* parser
under that vendor produces pure JSON. 128 vendors mix formats across their
products and get `.log`.

## Results over the full corpus

6,022 parsers across 304 vendors:

| Metric | Result |
|---|---|
| All `Conditions` satisfied | 5,931 / 6,022 (**98.5%**) |
| Field-regex coverage, mean | **89.9%** |
| Field-regex coverage, median | **100%** |
| Parsers at 100% field coverage | 3,347 (**55.6%**) |
| JSON bodies that actually parse | 1,831 / 2,154 (**85.0%**) |
| Filler tokens with ambiguous bounds | **0** |

`src/jam_check.py` measures that last row.

Coverage is the functional property — it answers "would the upstream parser (or a Cribl
pipeline using these patterns) extract the fields from this line". Conditions
being satisfied is what makes a line *valid* for its parser at all.

An earlier flat-concatenation-only version scored higher raw coverage (95.4%
mean, 71.9% at full coverage) but only 8.9% well-formed JSON. For datagen output
that was the wrong trade, so ranking now treats malformed JSON as
disqualifying.

## Correctness model

The two config blocks are treated very differently, and that asymmetry drives
the whole design:

- **`Conditions` are mandatory.** Plain substring checks. A line is only valid
  if every one is present. They are also the single most informative part of the
  config, because they often name keys that no field regex touches.
- **`Fields` are opportunistic.** Each regex is applied independently; one that
  does not match simply extracts nothing. So they are *soft* targets, and the
  fraction satisfied is a quality score, not a pass/fail.

The tool therefore reports both: conditions satisfied (correctness) and field
regexes matched (quality). Nothing is assumed — the generated line is re-tested
against the original patterns, and the output includes the field table the parser
would actually extract from it.

## How it works

1. **Tolerant config read** (`parser_config.py`). The published HOCON is often
   malformed — unbalanced braces, missing commas between array entries. It is
   scanned rather than parsed. Triple-quoted regexes mean runs of 4+ quote
   characters are common (`""""key":"""`), handled by the rule that a run of
   *n* ≥ 3 quotes contributes *n* − 3 characters to the string body.

2. **Template resolution.** The doc generator leaves `${X.y.Fields}` in place
   *and* appends the referenced template body to the same file, so unioning every
   `Fields` array in a file resolves nearly all references locally. Safe to
   over-include, since unmatched field regexes are harmless.

3. **Semantic substitution** (`field_values.py`). Each `({name}inner)` group's
   name is looked up for an ordered list of candidate values; the first that
   `fullmatch`es `inner` wins and is spliced in as an escaped literal. This is
   why `({user}Root)` yields `Root` while `({user}[^"]{1,2000})` yields a
   realistic username — correctness is enforced either way. Nested groups are
   handled outermost-first (replacing an inner group first would invalidate its
   parent's offsets).

4. **Structural generation** (`log_synth.py`). The remaining regex is walked as
   an AST via `sre_parse`, emitting one concrete character per node, so literal
   keys, delimiters and quantifiers come out verbatim. Optional whitespace is
   context-sensitive: a space after `:` reads like real JSON, a space before a
   closing quote does not.

5. **Two assembly strategies, ranked** (`reverse_log.py`). Both are built for
   every parser and the better-verifying one wins:

   - *Flat concatenation.* Fragments bucketed by anchor key (so eight regexes
     probing one JSON key don't become eight duplicate members), joined per
     detected wire format. Best for CEF, key=value and syslog.
   - *Tree assembly* (`json_tree.py`). A key **path** is inferred per capture
     group and a real object tree is built, then serialized. Best for nested
     JSON. Separator style is not recoverable from the config, so all three
     styles are tried and the one satisfying the most constraints is kept.

   Each assembler is run under four generation policies — whether an alternation
   resolves to its shortest or first-non-empty branch, crossed with whether an
   *optional* wide span gets filler or stays empty. Ranking is `all conditions
   satisfied` > `well-formed JSON` > `field coverage` > `cosmetic preference`.
   Malformed JSON is disqualifying for datagen output even when it would match
   more field regexes, and because every policy is verified independently, a
   cosmetic preference can never cost coverage.

   The optional-span policy exists because filling a span whose minimum length
   is zero produced scaffolding with no delimiter jammed against a real value:
   `\Wsuser=[^=]{0,2000}?(({user_email}...))` came out as
   `suser=FILLMEjdeslauriers@corp.example.com`. Leaving it empty is preferred,
   but a handful of parsers have *other* patterns that only match when the span
   is non-empty, so both are tried.

   Any still-unsatisfied condition is then injected in a shape that preserves
   the format, and reported separately — those are placeholders, not recovered
   data.

6. **Variation.** `build_samples()` re-runs the pipeline with an increasing
   `variant`, which rotates each field's candidate list and shifts the instant
   behind every timestamp. Timestamp *format* ordering stays fixed, because the
   regex pins the format while the instant is free. Every variant is verified
   independently and duplicates are dropped.

## What it cannot recover, by construction

- **The original line.** Infinite preimage. You get a member of the matched
  language, not the source.
- **Field order.** Field regexes match independently and mostly unanchored.
- **Values of keys named only in `Conditions`.** The key is known; the value is
  not. These appear as `"placeholder"` and are counted as injected.
- **Un-captured scaffolding.** A CEF header the parser never captures beyond
  `|Vendor|Product|` cannot be rendered faithfully — the information is not in
  the config. This is the lossy direction of a capture group, not a bug.

## Data-quality findings in the published corpus

Worth knowing if you build anything else on this repo:

- **Patterns that cannot terminate.** Palo Alto NGFW's `pan-virus-alert` carries
  `,THREAT,([^,]{0,2000}.){55}({host}[^,]{1,2000}),`. Splitting a subject across
  55 variable-length groups is astronomically ambiguous, and CPython's `re` does
  not check signals while matching, so it cannot be interrupted once started.
  `log_synth.redos_risk()` detects this shape statically; such patterns are
  excluded from the coverage denominator rather than scored as misses.
- **Truncated patterns.** The same file ends mid-regex: `,THREAT(,[^,]{0,2000}){40`.
- **Mid-pattern inline flags.** Many parsers use `(?i)` partway through a
  pattern (`"{1,20}(?i)accountId`). Python deprecated this; it warns on 3.9 and
  errors on newer versions. Run with `-W ignore::DeprecationWarning`.
- **Malformed HOCON throughout** — unbalanced braces, missing commas between
  array entries. Strict parsing is not an option.

## Known weakness: uncaptured positional scaffolding

JSON output is good. CEF and syslog output is functionally correct but
cosmetically synthetic, and the reason is structural rather than fixable by
better heuristics.

A parser that pulls severity out of a CEF header with
`\|[^|]*\|[^|]*\|[^|]*\|({alert_severity}[^|]*)\|` tells you that four
pipe-delimited fields precede severity, and *nothing whatever* about their
contents. Those positions come out as filler. `assemble_cef` fixes the cases it
can — it emits a real `CEF:0|Vendor|Product|1.0|Sig|Name|5|` header built from
the parser's own `Vendor`/`Product` plus any `|Vendor|Product|` segment pinned
by a condition — but where a parser captures header fields *positionally*, flat
assembly wins on coverage and the filler stays.

Same lossy direction as everything else here: a capture group states that
something is there, not what it was.

## Multi-line events are flattened

HOCON triple-quoted strings can span lines, so **364 parsers (6%)** have a
literal newline inside a field pattern — they describe genuinely multi-line
events (Windows event XML, stack traces). Generated lines are flattened to a
single line, because a datagen file is line-oriented and an event containing a
newline becomes two broken events on replay.

The cost is measured: flattening drops mean field coverage from 91.1% to 89.9%
and full coverage from 58.5% to 55.5%, since a pattern requiring a newline can
no longer match. No `Conditions` anywhere in the corpus contain a newline, which
is why condition satisfaction is unaffected at 98.5%.

If you need a genuinely multi-line sample for one of those parsers, the sample
file needs an event breaker in Cribl rather than one-event-per-line replay.

## Known weakness: nested-structure patterns

The remaining 15% of JSON bodies that do not parse are mostly parsers whose
patterns straddle nested structure in ways the key-path inference in
`json_tree.py` misreads — a wildcard that crosses an object boundary makes a
child look like a sibling, or vice versa. The affected lines still satisfy their
conditions; they just are not well-formed JSON, and `_index.tsv` flags them.

## Layout

```
src/                 code (kept out of the data directory)
  parser_config.py   tolerant HOCON-ish reader
  field_values.py    normalized field name -> candidate values
  log_synth.py       regex AST -> concrete string
  json_tree.py       key-path inference and object-tree assembly
  reverse_log.py     strategies, ranking, verification, CLI
  make_sample.py     pick one parser -> datagen file + NOTES.md  <- start here
  emit_datagen.py    bulk per-vendor datagen emitter
  jam_check.py       measures filler tokens with ambiguous boundaries
  survey.py          corpus shape survey
  survey2.py         template locality / regex feature survey
vendor-data/         sparse clone of Content-Doc (untrusted input)
datagen/             generated output + _index.tsv
```

## License

Apache License 2.0 — see [LICENSE](LICENSE).

The parser-definition corpus this derives from is also Apache-2.0 and is
**not redistributed here**: it is read from a local checkout supplied via
`CORPUS_DIR`, and that checkout is gitignored. [NOTICE](NOTICE) records the
dependency and the modifications made, which is what Apache-2.0 §4(a)–(c)
require of a derivative work. Both files are copied into the pack tarball,
since the tarball is itself a distribution.

## Injecting a scenario into Cribl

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
carries an explicit per-event `time`; `/raw` would leave the receiving source to
stamp arrival time and collapse the whole chain into one instant.

> Not chosen: the **Cribl HTTP** source. It looks like the natural target but is
> documented as Cribl-to-Cribl transfer only, distributed deployments only, and
> with no event breaker support — so it cannot recover the timestamps.

### Setup

1. Expose a Splunk HEC source on a Cribl Stream worker.
2. Set `baseUrl` and the HEC token in [`config/proxies.yml`](config/proxies.yml)
   under the `hec` entry. The SPA appends `/services/collector/event`, so
   `baseUrl` must not include that path.
3. The browser sends only the Cribl platform bearer token; the proxy layer
   injects the HEC token server-side, so it never reaches the page.

For local testing, switch the route to **direct URL** and supply a token — that
path is subject to CORS and does send the token from the page, so it is not for
production.

### Run id and dry run

Every event carries `fields.datagen_run_id`, e.g.
`credential-phishing-20261119T015253Z-io2g`. Without it, firing the same
scenario twice produces two indistinguishable overlapping chains; with it you
can isolate one attempt.

**Dry run shows the exact bytes** before anything is sent. That matters more
than usual here: the wire details could not be verified against Cribl's docs
(two of the relevant pages refuse automated fetches), and the credential is
injected out of sight by the proxy layer. Credentials are redacted in the
preview and in the downloadable payload.

Delivery reports each request separately rather than collapsing to one success
flag — a partial delivery is a real outcome, and rounding it up to success would
mean claiming a chain landed when half of it did not.

New transports implement the `Transport` interface in
[`src/engine/transport.ts`](src/engine/transport.ts); the shape most likely to
need correcting is isolated behind that one boundary.

## Detection test case: agent swarm

`AGENT_SWARM` in [`src/scenarios.ts`](src/scenarios.ts) is a deliberately
different *shape* of scenario. The signal is not a sequence of five distinctive
events — it is **cardinality, rate and breadth**:

| property | value |
|---|---|
| events | **116** across 7 steps |
| window | 46 minutes, ending at the trigger |
| distinct egress addresses | 13 |
| distinct accounts touched | 20 |
| distinct exploit payloads | 12 of 12 on the wire |
| median gap between events | under 20s |

A detection for this keys on distinct-source-count, distinct-target-count and
events-per-minute, so **one event per step could never trigger it**. Hence the
`repeat` / `spreadSec` / `vary` fields on a step: a burst emits N events across
a tight window with chosen roles varying per event. Holding everything constant
would emit the same event N times, which reads as a replay rather than a swarm.

Behavioural signatures the chain encodes:

- **breadth before depth** — all enumeration completes before the first exploit
  attempt (asserted by test)
- **thin spraying** — one attempt per account across 20 accounts, which is what
  distinguishes spraying from brute force and dodges lockout thresholds
- **machine pace** — 20 accounts enumerated in 2m20s
- **immediate pivot** — recon to exploitation inside the hour

### What the corpus cannot give you

The obvious external-recon techniques — **T1595 Active Scanning, T1590 / T1592 /
T1589 reconnaissance** — are not in the corpus at all. The mappings cover
telemetry an enterprise can actually see, and pre-compromise scanning from the
internet largely is not. So the chain starts where observability starts: at
service and account enumeration.

### One authoring constraint worth knowing

Account enumeration (T1087) is placed on **endpoint**, not identity. Not
arbitrary: no identity product in the corpus covers both T1087 and T1110 — the
product sets intersect at **zero** — so putting both on identity would force two
different PAM vendors into one category, the exact tell the stack is meant to
prevent. All 15 endpoint products covering T1087 also cover T1135, so
enumeration sits coherently beside the share sweep, which is also where a swarm
working from a foothold would really be observed.

Burst steps render as collapsible groups showing count, span and events/minute —
116 stacked editors would be unusable, so the first three of each burst are
shown and the rest expand on demand. Editing stays per-event.

## Composing your own scenario

**Edit steps** on any catalogue scenario, or **New scenario** for a blank one.
Steps can be added, reordered, removed, given a burst size and told which entity
roles vary per event.

The composer's point is not the form — it is catching the two failure modes
that are invisible until generate time, both of which were hit while authoring
the built-in chains by hand:

**An unresolvable pair.** A (technique, category) combination with nothing
behind it yields a step that silently produces no events. The category picker
shows live parser and product counts per category, and a dead end is named with
the alternatives:

> step 1 will produce nothing — no parser observes T1087 as print; available:
> endpoint (41), identity (14), network (9)

**An incoherent category.** Two steps in one category whose product sets do not
intersect force the stack to draw from two vendors of the same type — the exact
tell the stack exists to prevent. T1087 and T1110 share *zero* identity
products, so that pairing cannot be made coherent however the planner is
written:

> identity is used by steps 1, 2, 3 but no single product observes all of them,
> so the scenario will draw from two vendors of the same type. Dropping or
> re-categorising steps 1, 2 would fix it.

A step is named as the culprit when removing it would leave the rest coherent.
If two steps are jointly responsible no single removal fixes it, and none is
blamed.

Offsets count backward from the trigger, so a well-ordered chain descends.
Out-of-order offsets are flagged with a one-click re-space.

### Saving

**Save to this browser** keeps a scenario in `localStorage`. Editing a built-in
and saving **forks** it to a new id rather than shadowing it — the built-ins
live in code and cannot be overwritten, and a duplicate id would collide on
React keys, run ids and filenames. **Export JSON** is the way to move a scenario
between browsers, or to commit it alongside the built-ins in
[`src/scenarios.ts`](src/scenarios.ts).
