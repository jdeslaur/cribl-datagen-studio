"""Second survey: template locality, regex feature usage, condition shapes.

Usage: python3 -I survey2.py <DataSources-dir>
"""
import re
import sys
from collections import Counter
from pathlib import Path

root = Path(sys.argv[1])
files = sorted(root.glob("*/*/Ps/*.md"))

ref_re = re.compile(r"\$\{([A-Za-z0-9_]+)\.([A-Za-z0-9_.\-]+)\.Fields\}")
defn_re = re.compile(r"^[ \t]*([A-Za-z0-9_.\-]+)[ \t]*=[ \t]*\{", re.M)

local = nonlocal_ = norefs = 0
missing = Counter()
all_defs = set()
feat = Counter()
cond_count = Counter()
escaped_json = 0

for f in files:
    text = f.read_text(errors="replace")
    defs = set(defn_re.findall(text))
    all_defs |= defs
    refs = ref_re.findall(text)
    if not refs:
        norefs += 1
    else:
        for _ns, name in refs:
            if name in defs:
                local += 1
            else:
                nonlocal_ += 1
                missing[name] += 1

    # regex feature usage inside triple-quoted field patterns
    if r'\\?"' in text:
        escaped_json += 1
    for name, pat in [
        ("lookahead (?=", "(?="), ("neg lookahead (?!", "(?!"),
        ("lookbehind (?<=", "(?<="), ("neg lookbehind (?<!", "(?<!"),
        ("backref \\1", r"\1"), ("non-capture (?:", "(?:"),
        ("anchor ^", "^"), ("anchor $", "$"),
        ("\\W", r"\W"), ("\\b", r"\b"),
        ("nested alternation |", "|"),
    ]:
        if pat in text:
            feat[name] += 1

    m = re.search(r"Conditions\s*=\s*\[(.*?)\]", text, re.S)
    if m:
        n = len(re.findall(r'"""(.*?)"""', m.group(1), re.S))
        cond_count[min(n, 10)] += 1

print(f"files: {len(files)}")
print(f"\n--- template ref locality ---")
print(f"  files with no refs:        {norefs}")
print(f"  refs resolved in-file:     {local}")
print(f"  refs NOT in-file:          {nonlocal_}")
print(f"  distinct missing names:    {len(missing)}")
for k, v in missing.most_common(12):
    print(f"    {k:<50} {v}  (defined somewhere else in repo: {k in all_defs})")

print(f"\n--- regex features (files containing) ---")
for k, v in feat.most_common():
    print(f"  {k:<22} {v}")
print(f"\n  files using \\\\?\" escaped-JSON dual matching: {escaped_json}")

print(f"\n--- number of Conditions per parser ---")
for k in sorted(cond_count):
    label = f"{k}" if k < 10 else "10+"
    print(f"  {label:>3} conditions: {cond_count[k]}")
