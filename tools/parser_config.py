"""Tolerant reader for upstream parser-definition files.

See ATTRIBUTION.md for the corpus these are read from.

The .md files under DataSources/<Vendor>/<Product>/Ps/ contain a ```Java fence
holding HOCON-ish parser config. The published config is frequently malformed
(unbalanced braces, missing commas between array entries, stray tabs), so this
reads it by scanning rather than by strict parsing.

Quoting note: HOCON triple-quoted strings are used for regexes, and the regexes
themselves contain quotes, so runs of 4+ quote characters are common:
    \"\"\"\"abx_message_id":\"\"\"   ->  opening \"\"\" + content '"abx_message_id":' + closing \"\"\"
A run of n>=3 quotes contributes n-3 quote characters to the string body.
"""
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import List, Optional

SCALAR_KEYS = ("Name", "Vendor", "Product", "Lms", "DataType", "TimeFormat")

# Upstream product naming is rewritten to neutral equivalents as the config is
# read, so nothing downstream -- generated samples, notes, filenames -- carries
# it. The rewrite is applied to the *patterns* as well as to the output they
# produce, which is what keeps field coverage intact: a pattern anchored on
# `collector_host=` still matches a line containing `collector_host=`.
#
# Ordered: the underscore-prefix form is handled first so that collector
# metadata keys read naturally rather than becoming `ueba_host`.
# The first rule is deliberately case-SENSITIVE: the lowercase prefix is the
# collector metadata-key convention inside field patterns (`..._host=`,
# `..._EventTime=`), whereas the capitalized form appears in product names and
# directory paths. Matching case-insensitively turned the product directory
# `..._Advanced_Analytics` into `collector_Advanced_Analytics`.
SCRUB_RULES = (
    (re.compile(r"exabeam_"), "collector_"),
    (re.compile(r"Exabeam", re.I), "UEBA"),
)


def scrub(text):
    """Rewrite upstream product naming out of a config string."""
    if not text:
        return text
    for rx, repl in SCRUB_RULES:
        text = rx.sub(repl, text)
    return text


@dataclass
class Parser:
    path: str
    name: str = ""
    vendor: str = ""
    product: str = ""
    lms: str = ""
    data_type: str = ""
    time_format: str = ""
    conditions: List[str] = field(default_factory=list)
    own_fields: List[str] = field(default_factory=list)
    template_fields: List[str] = field(default_factory=list)
    template_refs: List[str] = field(default_factory=list)

    @property
    def all_fields(self) -> List[str]:
        """Template fields first (base), then parser-specific overrides."""
        return self.template_fields + self.own_fields

    @property
    def display_path(self) -> str:
        """Scrubbed path, for notes and reports. `path` stays real for file IO."""
        return scrub(self.path)


def _read_string(text: str, i: int):
    """Read a quoted string starting at text[i] == '"'. Returns (value, next_i)."""
    n = len(text)
    q = 0
    while i + q < n and text[i + q] == '"':
        q += 1

    if q >= 3:
        # Triple-quoted. Opening run of q quotes yields q-3 leading body quotes.
        body = ['"' * (q - 3)]
        i += q
        while i < n:
            if text[i] == '"':
                run = 0
                while i + run < n and text[i + run] == '"':
                    run += 1
                if run >= 3:
                    body.append('"' * (run - 3))
                    return "".join(body), i + run
                body.append('"' * run)
                i += run
            else:
                body.append(text[i])
                i += 1
        return "".join(body), n  # unterminated

    if q == 2:
        return "", i + 2  # empty string ""

    # Single-quoted, with backslash escapes.
    i += 1
    body = []
    while i < n:
        c = text[i]
        if c == "\\" and i + 1 < n:
            body.append(text[i : i + 2])
            i += 2
        elif c == '"':
            return "".join(body), i + 1
        else:
            body.append(c)
            i += 1
    return "".join(body), n


def _read_array(text: str, i: int):
    """Read a [ ... ] array of strings starting at text[i] == '['.

    Returns (items, next_i). Tolerates missing commas between entries.
    """
    assert text[i] == "["
    i += 1
    items: List[str] = []
    n = len(text)
    while i < n:
        c = text[i]
        if c == "]":
            return items, i + 1
        if c == '"':
            val, i = _read_string(text, i)
            items.append(val)
        else:
            i += 1
    return items, n  # unterminated


def _fence_body(text: str) -> str:
    m = re.search(r"```[A-Za-z]*\n(.*?)(?:\n```|\Z)", text, re.S)
    return m.group(1) if m else text


def parse_file(path) -> Parser:
    path = Path(path)
    body = _fence_body(path.read_text(errors="replace"))
    p = Parser(path=str(path))

    for key in SCALAR_KEYS:
        m = re.search(rf"^[ \t]*{key}[ \t]*=[ \t]*(.*)$", body, re.M)
        if not m:
            continue
        rest = m.group(1).strip()
        if rest.startswith('"'):
            val, _ = _read_string(rest, 0)
        else:
            val = rest.split("#")[0].strip()
        setattr(
            p,
            {
                "Name": "name",
                "Vendor": "vendor",
                "Product": "product",
                "Lms": "lms",
                "DataType": "data_type",
                "TimeFormat": "time_format",
            }[key],
            val,
        )

    p.template_refs = re.findall(r"\$\{([A-Za-z0-9_]+\.[A-Za-z0-9_.\-]+\.Fields)\}", body)

    # First Conditions array belongs to the parser itself.
    m = re.search(r"^[ \t]*Conditions[ \t]*=[ \t]*\[", body, re.M)
    if m:
        p.conditions, _ = _read_array(body, m.end() - 1)

    # Every Fields array in the file. The doc generator emits the parser's own
    # Fields first, then appends the body of any referenced template, so the
    # first array is "own" and the remainder are template bases. Unioning them
    # is safe: field regexes are applied optionally, so an extra pattern
    # that does not match simply does not extract.
    arrays = []
    for m in re.finditer(r"^[ \t]*Fields[ \t]*=[ \t]*(?:\$\{[^}]*\})?[ \t]*\[", body, re.M):
        items, _ = _read_array(body, m.end() - 1)
        arrays.append(items)
    if arrays:
        p.own_fields = arrays[0]
        for extra in arrays[1:]:
            p.template_fields.extend(extra)

    # Rewrite product naming out of everything the rest of the pipeline sees.
    # Patterns and conditions are rewritten together with the values they match,
    # so constraints stay internally consistent and field coverage is preserved.
    for attr in ("name", "vendor", "product", "lms", "data_type", "time_format"):
        setattr(p, attr, scrub(getattr(p, attr)))
    p.conditions = [scrub(c) for c in p.conditions]
    p.own_fields = [scrub(f) for f in p.own_fields]
    p.template_fields = [scrub(f) for f in p.template_fields]

    return p


def iter_parsers(datasources_dir):
    for f in sorted(Path(datasources_dir).glob("*/*/Ps/*.md")):
        yield parse_file(f)
