"""Pick one parser definition and produce a Cribl datagen sample file for it.

Find a parser:

    python3 -I make_sample.py --corpus <DataSources> --find cloudtrail
    python3 -I make_sample.py --corpus <DataSources> --find "abnormal"

Generate samples for one:

    python3 -I make_sample.py --corpus <DataSources> --parser abnormal-dlp-email-alert --out samples
    python3 -I make_sample.py --path <path-to-pC_x.md> --out samples --samples 10

Writes two files per parser:

    <parser>.log / .json   the datagen file: raw events, one per line
    <parser>.NOTES.md      what was recovered, what was invented, what to fix

The notes matter as much as the data. Everything the parser pins -- delimiters,
JSON keys, literal values from `Conditions` -- is reproduced exactly, but the
contents of any capture group are unrecoverable in principle, so the notes say
plainly which tokens a human still needs to replace.
"""
import argparse
import os
import sys
from collections import Counter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from parser_config import iter_parsers, parse_file  # noqa: E402
from field_values import VALUES  # noqa: E402
from log_synth import FILL_TOKEN  # noqa: E402
from reverse_log import EXTENSION, build_samples  # noqa: E402

PLACEHOLDER = "placeholder"
DEFAULT_CORPUS = "vendor-data/Content-Doc/DataSources"


def find(corpus, needle):
    needle = needle.lower()
    hits = []
    for p in iter_parsers(corpus):
        blob = " ".join([p.name, p.vendor, p.product, p.data_type, p.path]).lower()
        if needle in blob:
            hits.append(p)
    return hits


def locate(corpus, name):
    for p in iter_parsers(corpus):
        if p.name == name:
            return p
    matches = [p for p in iter_parsers(corpus) if name.lower() in p.name.lower()]
    if len(matches) == 1:
        return matches[0]
    if matches:
        raise SystemExit(
            "Ambiguous --parser; matches:\n  "
            + "\n  ".join(sorted(m.name for m in matches)[:25])
        )
    raise SystemExit(f"No parser named {name!r}. Try --find.")


def provenance(field, value, pinned, conditions=()):
    if field in pinned and pinned[field] == value:
        return "**recovered** from Conditions"
    # A bare quoted condition such as `"Spam"` pins a value without naming its
    # key, so the match has to be made on the value itself.
    bare = {c.strip().strip('"') for c in conditions if c}
    if value in bare:
        return "**recovered** from Conditions"
    if FILL_TOKEN in value:
        return "**synthetic — replace**"
    if value == PLACEHOLDER:
        return "**placeholder — replace**"
    if field in VALUES:
        return "generated (known field type)"
    return "generated (structural)"


def write_notes(path, parser, samples):
    first = samples[0]
    n_fields = first["n_fields"]
    cov = 100.0 * first["n_matched"] / n_fields if n_fields else 0.0
    pinned = first.get("pinned", {})

    fill_count = sum(s["line"].count(FILL_TOKEN) for s in samples)
    ph_count = sum(s["line"].count(f'"{PLACEHOLDER}"') for s in samples)

    with open(path, "w", encoding="utf-8") as fh:
        w = fh.write
        w(f"# Sample data: `{parser.name}`\n\n")
        w(f"- **Vendor / Product**: {parser.vendor} / {parser.product}\n")
        w(f"- **Data type**: `{parser.data_type}`\n")
        if parser.time_format:
            w(f"- **Time format**: `{parser.time_format}`\n")
        w(f"- **Collected via (Lms)**: {parser.lms}\n")
        w(f"- **Detected wire format**: {first['format']}\n")
        w(f"- **Events generated**: {len(samples)}\n")
        w(f"- **Source parser**: `{parser.display_path}`\n\n")

        w("## Verification\n\n")
        ok = len(parser.conditions) - len(first["missing_conditions"])
        w(f"- Conditions satisfied: **{ok}/{len(parser.conditions)}**\n")
        w(f"- Field regexes matched: **{first['n_matched']}/{n_fields}** ({cov:.0f}%)\n")
        if first["json_valid"] is not None:
            w(f"- JSON well-formed: **{'yes' if first['json_valid'] else 'no'}**\n")
        if first["missing_conditions"]:
            w(f"- **Unsatisfied conditions**: {first['missing_conditions']}\n")
        w("\nEvery line in the datagen file was checked against this parser's own\n")
        w("patterns, so the fields below are what it will actually extract.\n\n")

        w("## Fields this parser extracts\n\n")
        w("| Field | Example value | Where it came from |\n|---|---|---|\n")
        for k in sorted(first["captures"]):
            v = first["captures"][k]
            v = v if len(v) <= 70 else v[:67] + "..."
            v = v.replace("|", "\\|")
            src = provenance(k, first["captures"][k], pinned, parser.conditions)
            w(f"| `{k}` | `{v}` | {src} |\n")

        w("\n## Needs a human\n\n")
        if not fill_count and not ph_count:
            w("Nothing obvious. Values are plausible but invented — swap in real\n")
            w("hostnames, users and IPs from the target environment if the samples\n")
            w("need to look like they came off your own wire.\n")
        else:
            w("A capture group states that *something* occupies a position, never\n")
            w("what it was, so these tokens cannot be recovered from the parser and\n")
            w("are safe to overwrite — the surrounding structure is what matters.\n\n")
            n = len(samples)
            if fill_count:
                w(f"- `{FILL_TOKEN}` — **{fill_count} total, {fill_count // n} per event.**\n")
                w("  Positional fields the parser skips over (often CEF/LEEF header slots,\n")
                w("  or text between two anchored keys). Replace with realistic values for\n")
                w("  the format. A find-and-replace across the file is usually enough.\n")
                w("  The token is wrapped in whatever delimiter the surrounding character\n")
                w(f"  class permits — `<{FILL_TOKEN}>`, `_{FILL_TOKEN}_`, `[{FILL_TOKEN}]` —\n")
                w("  so you can always see where it starts and ends, even when it sits\n")
                w("  flush against a real value.\n")
            if ph_count:
                w(f'- `"{PLACEHOLDER}"` — **{ph_count} total, {ph_count // n} per event.**\n')
                w("  Keys named only in `Conditions`, so the parser proves the key exists\n")
                w("  but never reveals a value. Consult the vendor's API docs for the real\n")
                w("  shape. The keys themselves are correct and must stay.\n")

        w("\n## Do not change\n\n")
        w("These substrings are `Conditions` — plain substring checks the parser\n")
        w("requires. Remove one and the parser stops matching the event entirely.\n\n")
        for c in parser.conditions:
            if c:
                w(f"- `{c}`\n")

        w("\n## Feeding this into Cribl\n\n")
        w("The datagen file is raw events, one per line, in this source's native\n")
        w("format — no wrapper object. Point a Datagen source at it and each line\n")
        w("is replayed as one event.\n")


def emit(parser, outdir, n):
    samples = build_samples(parser, n)
    if not samples:
        raise SystemExit(f"Could not generate any passing sample for {parser.name!r}.")
    os.makedirs(outdir, exist_ok=True)
    fmt = Counter(s["format"] for s in samples).most_common(1)[0][0]
    data_path = os.path.join(outdir, parser.name + EXTENSION.get(fmt, ".log"))
    with open(data_path, "w", encoding="utf-8") as fh:
        for s in samples:
            fh.write(s["line"] + "\n")
    notes_path = os.path.join(outdir, parser.name + ".NOTES.md")
    write_notes(notes_path, parser, samples)

    first = samples[0]
    cov = 100.0 * first["n_matched"] / first["n_fields"] if first["n_fields"] else 0.0
    print(f"parser   : {parser.name}  ({parser.vendor} / {parser.product})")
    print(f"format   : {fmt}")
    print(f"events   : {len(samples)}" + ("" if len(samples) >= n else f"  (asked for {n}; see notes)"))
    print(f"verified : {first['n_matched']}/{first['n_fields']} field regexes ({cov:.0f}%), "
          f"{len(parser.conditions) - len(first['missing_conditions'])}/{len(parser.conditions)} conditions")
    fill = sum(s["line"].count(FILL_TOKEN) for s in samples)
    ph = sum(s["line"].count(f'"{PLACEHOLDER}"') for s in samples)
    if fill or ph:
        print(f"to fix   : {fill}x {FILL_TOKEN}, {ph}x \"{PLACEHOLDER}\"")
    print(f"data     : {data_path}")
    print(f"notes    : {notes_path}")
    return data_path, notes_path


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--corpus", default=DEFAULT_CORPUS)
    ap.add_argument("--find", help="search parser names, vendors, products, data types")
    ap.add_argument("--parser", help="exact (or unambiguous partial) parser name")
    ap.add_argument("--path", help="path to a pC_*.md parser file")
    ap.add_argument("--out", default="samples")
    ap.add_argument("--samples", type=int, default=10)
    args = ap.parse_args()

    if args.find:
        hits = find(args.corpus, args.find)
        if not hits:
            print(f"No parser matches {args.find!r}.")
            return
        print(f"{len(hits)} match(es):\n")
        print(f"{'PARSER':<46} {'VENDOR':<24} {'PRODUCT':<28} DATA TYPE")
        for p in sorted(hits, key=lambda x: (x.vendor, x.product, x.name))[:200]:
            print(f"{p.name[:45]:<46} {p.vendor[:23]:<24} {p.product[:27]:<28} {p.data_type}")
        if len(hits) > 200:
            print(f"... and {len(hits) - 200} more")
        print("\nThen: --parser <PARSER> --out samples")
        return

    if args.path:
        emit(parse_file(args.path), args.out, args.samples)
        return
    if args.parser:
        emit(locate(args.corpus, args.parser), args.out, args.samples)
        return
    ap.error("need --find, --parser or --path")


if __name__ == "__main__":
    sys.exit(main())
