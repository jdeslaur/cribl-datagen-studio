"""Survey the shape of the upstream parser-definition files.

Usage: python3 -I survey.py <DataSources-dir>
"""
import re
import sys
from collections import Counter
from pathlib import Path

root = Path(sys.argv[1])
files = sorted(root.glob("*/*/Ps/*.md"))

key_re = re.compile(r"^[ \t]*([A-Za-z_][A-Za-z0-9_]*)[ \t]*=", re.M)
tmpl_re = re.compile(r"\$\{([^}]+)\}")
field_re = re.compile(r"\(\{([A-Za-z0-9_]+)\}")

keys = Counter()
fence = Counter()
tmpl_unresolved = 0
tmpl_names = Counter()
fieldnames = Counter()
cond_styles = Counter()
no_conditions = 0
sizes = []

for f in files:
    text = f.read_text(errors="replace")
    lines = text.splitlines()
    fence.update([l.strip() for l in lines if l.strip().startswith("```") and len(l.strip()) > 3])
    for k in set(key_re.findall(text)):
        keys[k] += 1
    refs = tmpl_re.findall(text)
    if refs:
        tmpl_unresolved += 1
        tmpl_names.update(refs)
    fieldnames.update(field_re.findall(text))
    if re.search(r"^[ \t]*Conditions[ \t]*=", text, re.M):
        cond_styles["has Conditions"] += 1
    else:
        no_conditions += 1
    sizes.append(len(text))

print(f"files: {len(files)}")
print(f"\n--- fence languages ---")
for k, v in fence.most_common(10):
    print(f"  {k!r}: {v}")
print(f"\n--- top-level-ish keys (files containing) ---")
for k, v in keys.most_common(30):
    print(f"  {k:<24} {v}")
print(f"\n--- template refs ---")
print(f"  files with unresolved ${{...}}: {tmpl_unresolved}")
for k, v in tmpl_names.most_common(15):
    print(f"  {k:<70} {v}")
print(f"\n--- Conditions presence ---")
print(f"  with Conditions: {cond_styles['has Conditions']}   without: {no_conditions}")
print(f"\n--- most common capture field names ({len(fieldnames)} distinct) ---")
for k, v in fieldnames.most_common(40):
    print(f"  {k:<24} {v}")
print(f"\n--- size: min {min(sizes)} median {sorted(sizes)[len(sizes)//2]} max {max(sizes)} ---")
