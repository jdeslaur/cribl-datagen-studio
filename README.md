# Cribl datagen workspace

A shared log-generation engine and the Cribl apps built on it.

The engine reads a parser definition — the conditions and field regexes a parser
matches on — and works backwards to a raw log line that actually satisfies them.
Verified across 6,022 definitions from 304 vendors.

## Apps

| App | What it does | Status |
|---|---|---|
| [`packages/datagen-studio`](packages/datagen-studio) | Browse the parser catalogue, reverse a pasted parser definition, generate Datagen sample files, and fire point-in-time attack-chain simulations. | **1.0.0** — [release](https://github.com/jdeslaur/cribl-datagen-studio/releases/tag/v1.0.0) |
| `packages/ueba-baseline` | A normalized behavioural baseline for a set of credentials, which the attack scenarios are anomalous relative to. | planned |

Each app's own `README.md` is its Cribl Marketplace listing. Start there if you
want to install or use one.

## Packages

```text
packages/engine/          shared, platform-agnostic generation engine
packages/datagen-studio/  Cribl app
tools/                    offline Python implementation, for bulk generation
corpus/                   canonical exported corpus (generated, gitignored)
samples/                  committed example output
```

The engine is consumed as TypeScript **source** — there is no build step and no
`dist/`. Each app's Vite build transpiles it alongside its own sources.

## Getting started

```bash
npm install
CORPUS_DIR=/path/to/definitions npm run corpus   # export the catalogue, once
npm run dev                                       # datagen-studio on :5473
npm run test                                      # engine suites
npm run typecheck
```

The parser-definition corpus is third-party and **not vendored** — point
`CORPUS_DIR` at a local checkout laid out as
`<corpus>/<Vendor>/<Product>/Ps/*.md`. Without it, `npm run corpus` fails with
instructions rather than exporting an empty catalogue.

To build a shippable app package, run it from inside that app:

```bash
cd packages/datagen-studio && npm run package
```

Developer and architecture documentation is in [AGENTS.md](AGENTS.md).

## Verification

The browser engine is held to the offline Python implementation's numbers by a
full-corpus parity test, so a regression in generation quality fails the suite
rather than passing silently.

| Metric | Result |
|---|---|
| All conditions satisfied | 98.5% |
| Field coverage, mean / median | 89.9% / 100% |
| Parsers at 100% field coverage | 55.6% |
| JSON bodies well-formed | 85.0% |
| Hard errors | 0 |
| Filler tokens with ambiguous bounds | 0 |

## License

Apache License 2.0 — see [LICENSE](LICENSE).

This derives from a third-party parser-definition corpus that is also
Apache-2.0 licensed and is **not redistributed here**; it is read from a local
checkout at build time. [NOTICE](NOTICE) records that dependency and the
modifications made, as Apache-2.0 section 4 requires, and is packaged with
every app.
