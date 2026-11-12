"""Emit Cribl datagen sample files from the parser-definition corpus.

  python3 -I emit_datagen.py --corpus <DataSources-dir> --out datagen [--samples 10]
  python3 -I emit_datagen.py --corpus <DataSources-dir> --out datagen --vendor Amazon

One file per vendor. A datagen file is just sample data in the source's own
native format -- no JSON envelope -- so lines are written raw, one event per
line, and the extension follows the format detected from the parser:

  .json   every line is a complete JSON document (NDJSON)
  .log    anything else: CEF, LEEF, key=value, syslog, or JSON behind a prefix

A vendor whose parsers disagree on format gets .log, which replays correctly
regardless. `_index.tsv` records which parser produced which lines, plus the
verification numbers, so a weak sample set is visible rather than buried.
"""
import argparse
import os
import sys
from collections import Counter, defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from parser_config import iter_parsers, scrub  # noqa: E402
from reverse_log import EXTENSION, build_samples  # noqa: E402


def vendor_of(path):
    """DataSources/<Vendor>/<Product>/Ps/<file>.md -> Vendor"""
    parts = os.path.normpath(path).split(os.sep)
    try:
        i = parts.index("DataSources")
        return scrub(parts[i + 1])
    except (ValueError, IndexError):
        return "Unknown"


def product_of(path):
    parts = os.path.normpath(path).split(os.sep)
    try:
        i = parts.index("DataSources")
        return scrub(parts[i + 2])
    except (ValueError, IndexError):
        return "Unknown"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--corpus", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--samples", type=int, default=10)
    ap.add_argument("--vendor", action="append", default=[],
                    help="limit to these vendor directory names (repeatable)")
    ap.add_argument("--limit", type=int, help="stop after N parsers (for a quick trial)")
    args = ap.parse_args()

    os.makedirs(args.out, exist_ok=True)

    by_vendor = defaultdict(list)       # vendor -> [line, ...]
    fmt_votes = defaultdict(Counter)    # vendor -> Counter(format)
    index_rows = []
    stats = Counter()
    n = 0

    for parser in iter_parsers(args.corpus):
        vendor = vendor_of(parser.path)
        if args.vendor and vendor not in args.vendor:
            continue
        if args.limit and n >= args.limit:
            break
        n += 1

        try:
            got = build_samples(parser, args.samples)
        except Exception as e:  # noqa: BLE001
            stats["errored"] += 1
            index_rows.append((vendor, product_of(parser.path), parser.name,
                               parser.data_type, "0", "-", "-", f"error: {type(e).__name__}"))
            continue

        if not got:
            stats["no_samples"] += 1
            index_rows.append((vendor, product_of(parser.path), parser.name,
                               parser.data_type, "0", "-", "-", "no passing sample"))
            continue

        fmt = Counter(r["format"] for r in got).most_common(1)[0][0]
        clean = [r for r in got if not r["missing_conditions"]]
        cov = sum(r["n_matched"] / r["n_fields"] if r["n_fields"] else 0 for r in got) / len(got)

        for r in got:
            by_vendor[vendor].append(r["line"])
        fmt_votes[vendor][fmt] += len(got)

        stats["parsers"] += 1
        stats["lines"] += len(got)
        if len(got) >= args.samples:
            stats["full_sample_set"] += 1
        if len(clean) == len(got):
            stats["all_conditions_ok"] += 1

        index_rows.append((
            vendor, product_of(parser.path), parser.name, parser.data_type,
            str(len(got)), fmt, f"{100*cov:.0f}%",
            "ok" if len(clean) == len(got) else f"{len(got)-len(clean)} flawed",
        ))

    # Write one file per vendor.
    written = []
    for vendor, lines in sorted(by_vendor.items()):
        votes = fmt_votes[vendor]
        fmt = votes.most_common(1)[0][0] if len(votes) == 1 else None
        ext = EXTENSION.get(fmt, ".log") if fmt else ".log"
        path = os.path.join(args.out, vendor + ext)
        with open(path, "w", encoding="utf-8") as fh:
            for line in lines:
                fh.write(line + "\n")
        written.append((path, len(lines), fmt or f"mixed({len(votes)})"))

    index_path = os.path.join(args.out, "_index.tsv")
    with open(index_path, "w", encoding="utf-8") as fh:
        fh.write("vendor\tproduct\tparser\tdata_type\tsamples\tformat\tfield_coverage\tstatus\n")
        for row in index_rows:
            fh.write("\t".join(row) + "\n")

    print(f"parsers processed      : {n}")
    print(f"parsers with samples   : {stats['parsers']}")
    print(f"  full set of {args.samples:<2}       : {stats['full_sample_set']}")
    print(f"  all conditions clean : {stats['all_conditions_ok']}")
    print(f"  no passing sample    : {stats['no_samples']}")
    print(f"  errored              : {stats['errored']}")
    print(f"total sample lines     : {stats['lines']}")
    print(f"vendor files written   : {len(written)} -> {args.out}/")
    print(f"index                  : {index_path}")
    mixed = [w for w in written if str(w[2]).startswith("mixed")]
    if mixed:
        print(f"vendors with mixed formats (written as .log): {len(mixed)}")


if __name__ == "__main__":
    sys.exit(main())
