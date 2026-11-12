"""Reconstruct a plausible source log line from a parser definition.

  Single parser:  python3 -I reverse_log.py <path-to-pC_*.md> [-v]
  Corpus stats:   python3 -I reverse_log.py --corpus <DataSources-dir> [--limit N]

Correctness model: `Conditions` are mandatory substring checks, while
`Fields` regexes are applied opportunistically (a pattern that does not match
simply extracts nothing). So a line is *valid* if it satisfies every condition,
and its *quality* is the fraction of field regexes that also match. Both are
reported rather than assumed.
"""
import argparse
import json
import os
import re
import sys
from collections import Counter, OrderedDict

# Run under `python3 -I` (per repo convention for code that reads untrusted
# data), which drops the script directory from sys.path.
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from parser_config import parse_file, iter_parsers  # noqa: E402
from log_synth import (  # noqa: E402
    find_groups,
    generate,
    redos_risk,
    set_branch_policy,
    set_fill_optional,
    strip_names,
    substitute_semantics,
    synth_fragment,
    to_python_regex,
)
from json_tree import (  # noqa: E402
    SEPARATOR_STYLES,
    coerce,
    condition_members,
    insert,
    literal_members,
    path_for,
    serialize,
)
from json_tree import _keys_in as json_keys_in  # noqa: E402

JSON_MEMBER = re.compile(r'^\s*\\?"([^"\\]+)\\?"\s*:')
KV_PAIR = re.compile(r"^\s*\^?([A-Za-z_][\w.\-]*)\s*=")


def classify(pattern, fragment):
    """Return (kind, anchor) for a generated fragment. kind: json | kv | raw."""
    m = JSON_MEMBER.match(fragment)
    if m:
        return "json", m.group(1)
    m = KV_PAIR.match(fragment)
    if m:
        return "kv", m.group(1)
    p = pattern.lstrip("^")
    m = JSON_MEMBER.match(p)
    if m:
        return "json", m.group(1)
    m = KV_PAIR.match(p)
    if m:
        return "kv", m.group(1)
    return "raw", fragment[:16]


def compile_fields(patterns):
    """Compile field patterns to Python regexes.

    Returns (safe, unsafe). `unsafe` holds patterns that cannot be evaluated at
    all -- uncompilable, or nested-quantifier shapes that would not terminate --
    and they are excluded from the coverage denominator rather than counted as
    misses, since no line could be checked against them.
    """
    safe, unsafe = [], []
    for p in patterns:
        if not p.strip():
            continue
        if redos_risk(strip_names(p)):
            unsafe.append((p, "redos risk (nested quantifier)"))
            continue
        try:
            safe.append((p, re.compile(to_python_regex(p), re.S)))
        except re.error as e:
            unsafe.append((p, f"uncompilable: {e}"))
    return safe, unsafe


def tree_members(pattern, variant=0):
    """(path, value) pairs a JSON-shaped field pattern contributes to the tree."""
    out = []
    try:
        groups = find_groups(pattern)
        _subbed, chosen = substitute_semantics(pattern, None, variant)
    except Exception:  # noqa: BLE001 - published patterns are often malformed
        return out
    for start, _end, name, inner in groups:
        path = path_for(pattern, start)
        if not path:
            continue
        if name in chosen:
            value = chosen[name]
        else:
            try:
                value = generate(strip_names(inner))
            except Exception:  # noqa: BLE001
                continue
        out.append((path, value))
    return out


def _fragments(parser, pats, score, tree_mode, variant=0):
    """Synthesize and bucket fragments. Returns (members, kvs, raws, skipped)."""
    cands, skipped = [], []
    for pat in pats:
        frag, info = synth_fragment(pat, parser.time_format, variant)
        if frag is None:
            skipped.append((pat, info))
            continue
        cands.append((pat, frag))

    # Bucket by anchor so several regexes probing one key do not become several
    # duplicate members. Within a bucket keep the best-scoring fragment.
    buckets = OrderedDict()
    for pat, frag in cands:
        kind, anchor = classify(pat, frag)
        if tree_mode and kind == "json":
            kind = "raw"  # the tree owns JSON; don't emit a second object
        buckets.setdefault((kind, anchor), []).append((pat, frag))

    members, kvs, raws = [], [], []
    for (kind, _anchor), group in buckets.items():
        best = max(group, key=lambda pf: score(pf[1]))[1]
        if kind == "json":
            members.append(best.strip().rstrip(",").strip())
        elif kind == "kv":
            kvs.append(best.strip())
        else:
            raws.append(best.strip())
    return members, kvs, raws, skipped


def assemble_flat(parser, safe_pats, score, variant=0):
    """Concatenate fragments. Works well for CEF, key=value and syslog."""
    members, kvs, raws, skipped = _fragments(parser, safe_pats, score, False, variant)
    injected = []

    def render():
        body = "{" + ",".join(members) + "}" if members else ""
        prefix = " ".join(raws + kvs).strip()
        return (prefix + " " + body).strip() if prefix and body else (prefix or body)

    line = render()
    for i, cond in enumerate(parser.conditions):
        if not cond or cond in line:
            continue
        injected.append(cond)
        if re.fullmatch(r'\s*\\?"[^"]+\\?"\s*:\s*', cond):
            members.append(cond.strip() + ' "placeholder"')
        elif re.fullmatch(r'"[^":]*"', cond) and members:
            members.append(f'"context_{i}": {cond}')
        elif re.fullmatch(r"[\w.\-]+\s*=\s*[^\s]*", cond):
            kvs.append(cond)
        else:
            raws.append(cond)
        line = render()
    return line, injected, skipped


CEF_PIPES = re.compile(r"\|[A-Za-z0-9_ .\-]+\|[A-Za-z0-9_ .\-]+\|")


def looks_cef(parser):
    blob = " ".join(list(parser.conditions) + parser.all_fields)
    return "CEF:" in blob or bool(CEF_PIPES.search(blob))


def assemble_cef(parser, safe_pats, score, variant=0):
    """Assemble a real CEF record instead of concatenating loose fragments.

    CEF has a fixed 7-field header followed by key=value extensions:
        CEF:0|Vendor|Product|Version|SignatureID|Name|Severity|ext...
    The parsers only ever pin part of that header (usually via a condition like
    `|Forcepoint|Forcepoint DLP|`), so the pinned segment is reused verbatim
    where present and the rest is filled from the parser's Vendor/Product.
    """
    members, kvs, raws, skipped = _fragments(parser, safe_pats, score, False, variant)
    injected = []

    # Reuse a pinned |Vendor|Product| segment so its condition still matches.
    pinned_pipes = None
    for cond in parser.conditions:
        m = CEF_PIPES.search(cond or "")
        if m:
            pinned_pipes = m.group(0)
            break
    vendor = (parser.vendor or "Unknown").strip()
    product = (parser.product or "Unknown").strip()
    middle = pinned_pipes if pinned_pipes else f"|{vendor}|{product}|"
    sig = (parser.data_type or "event").strip() or "event"
    header = f"CEF:0{middle}1.0|{sig}|{sig}|5|"

    # Header-ish fragments must not be re-emitted inside the extension area.
    ext = [p for p in (raws + kvs) if "CEF:" not in p and not CEF_PIPES.search(p)]
    leftover = [p for p in (raws + kvs) if p not in ext]

    def render():
        body = " ".join(ext).strip()
        tail = " ".join(leftover).strip()
        line = (header + body).strip()
        return (line + " " + tail).strip() if tail else line

    line = render()
    for cond in parser.conditions:
        if not cond or cond in line:
            continue
        injected.append(cond)
        leftover.append(cond)
        line = render()
    return line, injected, skipped


def assemble_tree(parser, json_pats, safe_pats, score, variant=0):
    """Build a real object tree from inferred key paths, then serialize."""
    others = [p for p in safe_pats if p not in set(json_pats)]
    _m, kvs, raws, skipped = _fragments(parser, others, score, True, variant)
    injected = []

    tree = {}
    for pat in json_pats:
        for path, value in tree_members(pat, variant):
            insert(tree, path, coerce(value))
        for path, value in literal_members(pat):
            insert(tree, path, coerce(value))
    # Conditions pin exact key/value pairs and are authoritative over anything
    # a field regex guessed.
    pinned, keys_only = condition_members(parser.conditions)
    for path, value, _cond in pinned:
        insert(tree, path, coerce(value), force=True)
    for path, cond in keys_only:
        if path[0] not in tree:
            insert(tree, path, "placeholder")
            injected.append(cond)

    def render():
        prefix = " ".join(raws + kvs).strip()
        best, best_score = None, -1
        for style in SEPARATOR_STYLES:
            body = serialize(tree, style)
            cand = (prefix + " " + body).strip() if prefix else body
            # Separator style is not recoverable from the config, so try each
            # and keep whichever satisfies the most constraints.
            s = score(cand) + sum(1 for c in parser.conditions if c and c in cand)
            if s > best_score:
                best, best_score = cand, s
        return best

    line = render()
    for i, cond in enumerate(parser.conditions):
        if not cond or cond in line:
            continue
        injected.append(cond)
        m = re.fullmatch(r'\s*\\?"([^"]+)\\?"\s*:\s*', cond)
        if m:
            insert(tree, (m.group(1),), "placeholder")
        elif re.fullmatch(r'"[^":]*"', cond):
            insert(tree, (f"context_{i}",), cond.strip('"'))
        else:
            raws.append(cond)
        line = render()
    return line, injected, skipped


def detect_format(line, parser):
    """Classify a generated line's wire format, from the line and config.

    A datagen sample file is just sample data in the source's native format, so
    this drives the file extension and whether lines can share a file.
    """
    text = (line or "").strip()
    if not text:
        return "empty"
    if text.startswith("{") or text.startswith("["):
        try:
            json.loads(text)
            return "json"  # whole line is one JSON document -> NDJSON file
        except Exception:  # noqa: BLE001
            pass
    if "CEF:" in text or re.search(r"\|[A-Za-z0-9_ ]+\|[A-Za-z0-9_ ]+\|", text):
        return "cef"
    if "LEEF:" in text:
        return "leef"
    if re.search(r"\{.*\}", text, re.S):
        return "json-embedded"  # JSON body behind a syslog/kv prefix
    if len(re.findall(r"[\w.\-]+=[^\s=]", text)) >= 2:
        return "kv"
    return "raw"


EXTENSION = {
    "json": ".json",
    "cef": ".log",
    "leef": ".log",
    "json-embedded": ".log",
    "kv": ".log",
    "raw": ".log",
    "empty": ".log",
}


def sanitize(line):
    """Collapse embedded newlines so one event stays on one line.

    HOCON triple-quoted strings can span lines, so a condition or field pattern
    may itself contain a newline, which would otherwise split a single event
    across two lines in a line-oriented datagen file and break both halves.
    Sanitizing before verification means a condition that can only be satisfied
    with a newline is honestly reported as unsatisfied.
    """
    return re.sub(r"[\r\n\t]+", " ", line or "").strip()


def evaluate(line, parser, compiled):
    """Check a candidate line against every original constraint."""
    missing = [c for c in parser.conditions if c and c not in line]
    matched, unmatched, captures = [], [], {}
    for pat, rx in compiled:
        m = rx.search(line)
        if m:
            matched.append(pat)
            for name, val in (m.groupdict() or {}).items():
                if val is not None:
                    captures.setdefault(re.sub(r"__\d+$", "", name), val)
        else:
            unmatched.append((pat, "no match"))

    json_valid = None
    jm = re.search(r"\{.*\}", line, re.S)
    if jm:
        try:
            json.loads(jm.group(0))
            json_valid = True
        except Exception:  # noqa: BLE001
            json_valid = False

    return {
        "line": line,
        "n_matched": len(matched),
        "unmatched": unmatched,
        "missing_conditions": missing,
        "captures": captures,
        "json_valid": json_valid,
    }


def rank(ev, n_fields, realism=0):
    """Satisfying every condition outranks well-formed JSON, which outranks
    field coverage. Malformed JSON is disqualifying for datagen output even if
    it would match more field regexes.

    `realism` only breaks ties: a structurally correct CEF record is preferred
    over loose fragments that verify identically, but never at the cost of
    coverage, since coverage is measured and realism is not.
    """
    coverage = ev["n_matched"] / n_fields if n_fields else 0.0
    return (not ev["missing_conditions"], ev["json_valid"] is not False, coverage, realism)


def build_line(parser, verbose=False, variant=0):
    patterns = [p for p in parser.all_fields if p.strip()]
    compiled, unsafe = compile_fields(patterns)
    safe_pats = [p for p, _rx in compiled]

    def score(text):
        return sum(1 for _p, rx in compiled if rx.search(text))

    # Build every applicable strategy under both branch policies and keep
    # whichever verifies best. Flat concatenation suits kv/syslog, the tree
    # suits nested JSON, and the CEF assembler produces a structurally correct
    # record for CEF sources. Trying both branch policies means the cosmetic
    # "short" policy can never cost field coverage.
    # Generation policies, most-preferred first. Each is scored on how well it
    # verifies; `realism` only breaks ties, so a cosmetic preference can never
    # cost field coverage.
    POLICIES = (
        ("short", False, 3),
        ("content", False, 2),
        ("short", True, 1),
        ("content", True, 0),
    )
    json_pats = [p for p in safe_pats if json_keys_in(p)]
    strategies = []
    for branch, fill_opt, realism in POLICIES:
        set_branch_policy(branch)
        set_fill_optional(fill_opt)
        strategies.append(assemble_flat(parser, safe_pats, score, variant) + (realism,))
        if json_pats:
            strategies.append(
                assemble_tree(parser, json_pats, safe_pats, score, variant) + (realism,)
            )
        if looks_cef(parser):
            strategies.append(
                assemble_cef(parser, safe_pats, score, variant) + (realism + 4,)
            )
    set_branch_policy("short")
    set_fill_optional(False)

    best, best_meta, best_realism = None, None, 0
    for line, injected, skipped, realism in strategies:
        ev = evaluate(sanitize(line), parser, compiled)
        if best is None or rank(ev, len(compiled), realism) > rank(best, len(compiled), best_realism):
            best, best_meta, best_realism = ev, (injected, skipped), realism

    injected, skipped = best_meta
    pinned, _keys_only = condition_members(parser.conditions)
    return {
        "line": best["line"],
        "format": detect_format(best["line"], parser),
        # Values the config actually pins, as opposed to values we invented.
        "pinned": {path[-1]: value for path, value, _c in pinned},
        "n_fields": len(compiled),
        "n_matched": best["n_matched"],
        "unmatched": best["unmatched"],
        "skipped": skipped,
        "unsafe": unsafe,
        "conditions": list(parser.conditions),
        "missing_conditions": best["missing_conditions"],
        "injected_conditions": injected,
        "captures": best["captures"],
        "json_valid": best["json_valid"],
    }


def build_samples(parser, n=10, max_attempts=None):
    """Produce up to `n` distinct verified sample lines for one parser.

    Only lines that satisfy every condition and are not malformed JSON are
    kept, so a sample set is never silently worse than a single sample. If a
    parser cannot produce `n` distinct passing lines, fewer are returned --
    quietly padding with duplicates would misrepresent the variety available.
    """
    max_attempts = max_attempts or n * 3
    seen, out, best_failed = set(), [], None
    for variant in range(max_attempts):
        res = build_line(parser, variant=variant)
        line = res["line"]
        if not line or line in seen:
            continue
        passing = not res["missing_conditions"] and res["json_valid"] is not False
        if not passing:
            if best_failed is None or rank(res, res["n_fields"]) > rank(best_failed, best_failed["n_fields"]):
                best_failed = res
            continue
        seen.add(line)
        out.append(res)
        if len(out) >= n:
            break
    if not out and best_failed is not None:
        out.append(best_failed)  # better to emit a flawed sample than nothing
    return out


def report(parser, res, verbose=False):
    print(f"Parser      : {parser.name}")
    print(f"Vendor      : {parser.vendor} / {parser.product}   (Lms={parser.lms})")
    print(f"DataType    : {parser.data_type}")
    if parser.time_format:
        print(f"TimeFormat  : {parser.time_format}")
    if parser.template_refs:
        print(f"Templates   : {', '.join(sorted(set(parser.template_refs)))}")
    print()
    print("--- reconstructed source log ---")
    print(res["line"])
    print()
    ok_cond = not res["missing_conditions"]
    pct = 100.0 * res["n_matched"] / res["n_fields"] if res["n_fields"] else 0.0
    print("--- verification ---")
    print(f"  conditions satisfied : {len(res['conditions']) - len(res['missing_conditions'])}/{len(res['conditions'])}"
          + ("" if ok_cond else f"   MISSING: {res['missing_conditions']}"))
    print(f"  field regexes matched: {res['n_matched']}/{res['n_fields']}  ({pct:.0f}%)")
    if res["json_valid"] is not None:
        print(f"  JSON body parses     : {res['json_valid']}")
    if res["injected_conditions"]:
        print(f"  conditions injected  : {len(res['injected_conditions'])} (not derivable from Fields)")
    if res["unsafe"]:
        print(f"  patterns unevaluable : {len(res['unsafe'])} (excluded from denominator)")
        for pat, why in res["unsafe"]:
            print(f"      [{why}] {pat[:110]}")
    if res["skipped"]:
        print(f"  patterns unsynthesizable: {len(res['skipped'])}")
    print()
    print(f"--- fields the parser would extract from this line ({len(res['captures'])}) ---")
    for k in sorted(res["captures"]):
        v = res["captures"][k]
        v = v if len(v) <= 90 else v[:87] + "..."
        print(f"  {k:<22} {v}")
    if verbose and res["unmatched"]:
        print()
        print("--- unmatched field patterns ---")
        for pat, why in res["unmatched"]:
            print(f"  [{why}] {pat[:150]}")
    if verbose and res["skipped"]:
        print()
        print("--- unsynthesizable patterns ---")
        for pat, why in res["skipped"]:
            print(f"  [{why}] {pat[:150]}")


def corpus(dirpath, limit=None, progress=False, skip=()):
    n = 0
    cond_ok = 0
    field_pct = []
    fully = 0
    json_checked = json_ok = 0
    errors = Counter()
    skipped_paths = 0
    for parser in iter_parsers(dirpath):
        if limit and n >= limit:
            break
        n += 1
        if any(s in parser.path for s in skip):
            skipped_paths += 1
            n -= 1
            continue
        if progress:
            print(f"[{n}] {parser.display_path}", flush=True)
        try:
            res = build_line(parser)
        except Exception as e:  # noqa: BLE001
            errors[type(e).__name__] += 1
            continue
        if not res["missing_conditions"]:
            cond_ok += 1
        if res["n_fields"]:
            pct = res["n_matched"] / res["n_fields"]
            field_pct.append(pct)
            if pct == 1.0:
                fully += 1
        if res["json_valid"] is not None:
            json_checked += 1
            json_ok += bool(res["json_valid"])
    field_pct.sort()
    mean = sum(field_pct) / len(field_pct) if field_pct else 0
    median = field_pct[len(field_pct) // 2] if field_pct else 0
    print(f"parsers processed            : {n}")
    print(f"all conditions satisfied     : {cond_ok} ({100.0*cond_ok/max(n,1):.1f}%)")
    print(f"field-regex coverage (mean)  : {100*mean:.1f}%")
    print(f"field-regex coverage (median): {100*median:.1f}%")
    print(f"100% field coverage          : {fully} ({100.0*fully/max(n,1):.1f}%)")
    if json_checked:
        print(f"JSON bodies that parse       : {json_ok}/{json_checked} ({100.0*json_ok/json_checked:.1f}%)")
    if errors:
        print(f"hard errors                  : {dict(errors)}")
    if skipped_paths:
        print(f"skipped (--skip)             : {skipped_paths}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("path", nargs="?")
    ap.add_argument("--corpus")
    ap.add_argument("--limit", type=int)
    ap.add_argument("--progress", action="store_true", help="print each parser path before processing")
    ap.add_argument(
        "--skip",
        default="",
        help="comma-separated path substrings to skip (for patterns that backtrack catastrophically)",
    )
    ap.add_argument("-v", "--verbose", action="store_true")
    ap.add_argument("--samples", type=int, help="print N distinct verified sample lines")
    args = ap.parse_args()

    if args.path and args.samples:
        parser = parse_file(args.path)
        got = build_samples(parser, args.samples)
        print(f"{parser.name}: {len(got)}/{args.samples} distinct verified samples\n")
        for i, r in enumerate(got, 1):
            flag = "" if not r["missing_conditions"] else "  [CONDITIONS UNSATISFIED]"
            print(f"{i:>3}.{flag} {r['line']}")
        return

    if args.corpus:
        skip = tuple(s for s in args.skip.split(",") if s)
        corpus(args.corpus, args.limit, args.progress, skip)
        return
    if not args.path:
        ap.error("need a parser .md path or --corpus")
    parser = parse_file(args.path)
    res = build_line(parser, args.verbose)
    report(parser, res, args.verbose)


if __name__ == "__main__":
    sys.exit(main())
