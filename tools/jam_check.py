"""Measure how much filler ends up flush against real content.

A filler token jammed against a literal or a captured value (FILLMEjdoe@x.com)
leaves a human unable to tell where the placeholder ends. The bracketed form
(<FILLME>) is self-delimiting and does not count.

Usage: python3 -I jam_check.py <DataSources-dir> [limit]
"""
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from parser_config import iter_parsers  # noqa: E402
from log_synth import FILL_TOKENS  # noqa: E402
from reverse_log import build_line  # noqa: E402

# Match the longest token form first so "<FILLME>" is not read as a bare
# "FILLME" sitting next to a "<".
TOKEN = re.compile("|".join(re.escape(t) for t in sorted(FILL_TOKENS, key=len, reverse=True)))
CONTENT = re.compile(r"[A-Za-z0-9@._/:\-]")


def jam_hits(line):
    """Count filler tokens flush against real content.

    Adjacency is tested on the characters *outside* the whole token, and a token
    whose own first/last character is non-alphanumeric is self-delimiting, so a
    human can still see where it begins and ends.
    """
    hits = 0
    for m in TOKEN.finditer(line):
        tok = m.group(0)
        before = line[m.start() - 1] if m.start() > 0 else ""
        after = line[m.end()] if m.end() < len(line) else ""
        if not tok[0].isalnum():
            before = ""  # token supplies its own left boundary
        if not tok[-1].isalnum():
            after = ""
        if (before and CONTENT.match(before)) or (after and CONTENT.match(after)):
            hits += 1
    return hits

def main():
    root = sys.argv[1]
    limit = int(sys.argv[2]) if len(sys.argv) > 2 else None

    n = fill_lines = jam_lines = jam_tokens = delimited = bare = 0
    for parser in iter_parsers(root):
        if limit and n >= limit:
            break
        n += 1
        try:
            line = build_line(parser)["line"]
        except Exception:  # noqa: BLE001
            continue
        if "FILLME" in line:
            fill_lines += 1
        for m in TOKEN.finditer(line):
            if m.group(0) == "FILLME":
                bare += 1
            else:
                delimited += 1
        hits = jam_hits(line)
        if hits:
            jam_lines += 1
            jam_tokens += hits

    print(f"parsers sampled          : {n}")
    print(f"lines containing filler  : {fill_lines} ({100*fill_lines/max(n,1):.1f}%)")
    print(f"  self-delimiting form   : {delimited}")
    print(f"  bare FILLME            : {bare}")
    print(f"lines with jammed filler : {jam_lines} ({100*jam_lines/max(n,1):.1f}%)")
    print(f"jammed tokens            : {jam_tokens}")


if __name__ == "__main__":
    sys.exit(main())
