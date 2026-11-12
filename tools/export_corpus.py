"""Export the parser-definition corpus as JSON for the SPA to fetch.

Usage: python3 -I export_corpus.py [<DataSources-dir>] <out-dir>
       CORPUS_DIR=<dir> python3 -I export_corpus.py <out-dir>

Writes:
  <out>/index.json          one small row per parser, for search and listing
  <out>/v/<Vendor>.json     full definitions for that vendor, fetched on demand

Everything written here has already been through `parser_config.scrub`, so the
bundled corpus carries no upstream product naming. Splitting per vendor keeps
the initial payload small: the search index is a fraction of the full corpus,
and definitions load only when a vendor is opened.
"""
import json
import os
import re
import sys
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from corpus_dir import resolve  # noqa: E402
from parser_config import iter_parsers, scrub  # noqa: E402

SAFE = re.compile(r"[^A-Za-z0-9._-]+")


def slug(name):
    return SAFE.sub("_", name).strip("_") or "unknown"


def path_parts(path):
    parts = os.path.normpath(path).split(os.sep)
    try:
        i = parts.index("DataSources")
        return scrub(parts[i + 1]), scrub(parts[i + 2])
    except (ValueError, IndexError):
        return "Unknown", "Unknown"


def main():
    # Corpus location is supplied, not vendored; see tools/corpus_dir.py.
    src = resolve(sys.argv[1] if len(sys.argv) > 2 else None)
    out = sys.argv[-1]
    os.makedirs(os.path.join(out, "v"), exist_ok=True)

    index = []
    by_vendor = defaultdict(list)

    for p in iter_parsers(src):
        vendor, product = path_parts(p.path)
        fields = [f for f in p.all_fields if f.strip()]
        conditions = [c for c in p.conditions if c and c.strip()]
        index.append(
            {
                "name": p.name,
                "vendor": vendor,
                "product": product,
                "dataType": p.data_type,
                "nFields": len(fields),
                "nConditions": len(conditions),
            }
        )
        by_vendor[vendor].append(
            {
                "name": p.name,
                "vendor": vendor,
                "product": product,
                "dataType": p.data_type,
                "lms": p.lms,
                "timeFormat": p.time_format,
                "conditions": conditions,
                "fields": fields,
            }
        )

    vendors = []
    for vendor, parsers in sorted(by_vendor.items()):
        parsers.sort(key=lambda d: (d["product"], d["name"]))
        fn = slug(vendor) + ".json"
        with open(os.path.join(out, "v", fn), "w", encoding="utf-8") as fh:
            json.dump(parsers, fh, separators=(",", ":"), ensure_ascii=False)
        vendors.append(
            {
                "vendor": vendor,
                "file": fn,
                "nParsers": len(parsers),
                "products": sorted({d["product"] for d in parsers}),
            }
        )

    index.sort(key=lambda d: (d["vendor"], d["product"], d["name"]))
    with open(os.path.join(out, "index.json"), "w", encoding="utf-8") as fh:
        json.dump({"vendors": vendors, "parsers": index}, fh,
                  separators=(",", ":"), ensure_ascii=False)

    idx_kb = os.path.getsize(os.path.join(out, "index.json")) / 1024
    total_kb = sum(
        os.path.getsize(os.path.join(out, "v", v["file"])) for v in vendors
    ) / 1024
    print(f"parsers exported : {len(index)}")
    print(f"vendors          : {len(vendors)}")
    print(f"index.json       : {idx_kb:.0f} KB  (loaded up front)")
    print(f"vendor chunks    : {total_kb:.0f} KB total  (loaded on demand)")
    print(f"output           : {out}/")


if __name__ == "__main__":
    sys.exit(main())
