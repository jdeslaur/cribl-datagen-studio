"""Synthesize a log line that satisfies a parser definition's constraints.

Two-phase approach per field regex:

  1. Semantic substitution. Locate each ({name}inner) capture group,
     try candidate values for `name`, and keep the first whose value fully
     matches `inner`. Splice that value into the pattern as an escaped literal.
  2. Structural generation. Walk the resulting regex's AST (via sre_parse) and
     emit one concrete character per node, so the remaining unnamed structure
     (delimiters, literal keys, quantifiers, classes) comes out verbatim.

Then assemble fragments into one line according to the detected wire format and
verify the result against every original constraint.
"""
import os
import re
import sre_parse
import sre_constants as sc
import string
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from field_values import candidates  # noqa: E402

SAFE_POOL = string.ascii_lowercase + string.digits
BROAD_TARGET_LEN = 6  # chars to emit for an unbounded, wide character class

# How to resolve an alternation when no branch carries a capture group.
#   "short"   -> shortest rendering, including empty. Suppresses meaningless
#                scaffolding like the "aaaaaa=" from (\s{1,100}\w+=|\s{0,100}$).
#   "content" -> first non-empty rendering. Sometimes matches more field
#                regexes, because other patterns can key off that extra text.
# Both are tried per parser and the better-verifying result is kept, so neither
# policy can cost coverage.
BRANCH_POLICY = "short"


def set_branch_policy(policy):
    global BRANCH_POLICY
    BRANCH_POLICY = policy


# Whether to put filler in an *optional* wide span (one whose minimum length is
# zero). Leaving it empty is cleaner and avoids scaffolding jammed against a
# real value, but a few parsers have other patterns that only match when that
# span is non-empty. Both are tried per parser; empty wins ties.
FILL_OPTIONAL = False


def set_fill_optional(value):
    global FILL_OPTIONAL
    FILL_OPTIONAL = value


# --------------------------------------------------------------------------
# ({name}pattern) group handling
# --------------------------------------------------------------------------

def find_groups(pat):
    """Find named capture groups. Returns [(start, end, name, inner), ...].

    Scans with awareness of escapes and character classes so that parens inside
    [...] or escaped as \\( do not confuse the depth count. Returns outermost
    groups first; nested named groups appear after their parent.
    """
    out = []
    i, n = 0, len(pat)
    while i < n:
        if pat[i] == "\\":
            i += 2
            continue
        if pat[i] == "[":
            i = _skip_class(pat, i)
            continue
        m = re.match(r"\(\{([A-Za-z0-9_]+)\}", pat[i:])
        if m:
            start = i
            inner_start = i + m.end()
            end = _match_paren(pat, i)
            if end > 0:
                out.append((start, end, m.group(1), pat[inner_start : end - 1]))
        i += 1
    return out


def _skip_class(pat, i):
    """Return index just past the character class starting at pat[i] == '['."""
    j = i + 1
    if j < len(pat) and pat[j] == "^":
        j += 1
    if j < len(pat) and pat[j] == "]":
        j += 1  # literal ] as first member
    while j < len(pat):
        if pat[j] == "\\":
            j += 2
            continue
        if pat[j] == "]":
            return j + 1
        j += 1
    return len(pat)


def _match_paren(pat, i):
    """Return index just past the ')' matching the '(' at pat[i], or -1."""
    depth = 0
    j = i
    while j < len(pat):
        c = pat[j]
        if c == "\\":
            j += 2
            continue
        if c == "[":
            j = _skip_class(pat, j)
            continue
        if c == "(":
            depth += 1
        elif c == ")":
            depth -= 1
            if depth == 0:
                return j + 1
        j += 1
    return -1


def to_python_regex(pat):
    """Convert ({name}...) capture syntax to Python (?P<name>...).

    Duplicate names within one pattern are suffixed, since Python forbids
    repeated group names; the suffix is stripped when reporting captures.
    """
    seen = {}

    def repl(m):
        name = m.group(1)
        seen[name] = seen.get(name, 0) + 1
        suffix = "" if seen[name] == 1 else f"__{seen[name]}"
        return f"(?P<{name}{suffix}>"

    return re.sub(r"\(\{([A-Za-z0-9_]+)\}", repl, pat)


def strip_names(pat):
    """Turn every ({name}...) group into a plain (?:...) group.

    Needed before testing a candidate value against a group's inner pattern:
    the inner pattern may itself contain nested ({name}...) syntax, which is not
    valid Python regex and would make the test fail for the wrong reason.
    """
    return re.sub(r"\(\{[A-Za-z0-9_]+\}", "(?:", pat)


def substitute_semantics(pat, time_format=None, variant=0):
    """Replace ({name}inner) groups with concrete literal values where possible.

    Returns (new_pattern, {name: value}). Groups whose candidates all fail to
    match `inner` are downgraded to (?:inner) and recursed into, so nested
    named groups still get semantic values. `variant` selects a different value
    per sample.
    """
    chosen = {}
    return _substitute(pat, chosen, variant), chosen


def _substitute(pat, chosen, variant=0):
    groups = find_groups(pat)
    if not groups:
        return pat
    # Keep only outermost groups: they do not overlap, so replacing them
    # right-to-left keeps every remaining offset valid. Replacing a nested
    # group first would invalidate its parent's end offset.
    outer = [
        g
        for g in groups
        if not any(o[0] <= g[0] and g[1] <= o[1] and (o[0], o[1]) != (g[0], g[1]) for o in groups)
    ]
    outer.sort(key=lambda g: g[0], reverse=True)

    for start, end, name, inner in outer:
        probe = strip_names(inner)
        value = None
        for cand in candidates(name, variant):
            try:
                if re.fullmatch(probe, cand, re.S):
                    value = cand
                    break
            except re.error:
                break
        if value is None:
            # No usable value for this group; keep its structure and try to
            # place values in any groups nested inside it.
            replacement = "(?:" + _substitute(inner, chosen, variant) + ")"
        else:
            chosen[name] = value
            # Wrap in a capturing group so branch selection can still tell that
            # this alternative carries a real extracted value. Without it the
            # literal is indistinguishable from scaffolding and an alternation
            # like (N/A|({file_name}...)) would prefer the shorter "N/A".
            replacement = "(" + re.escape(value) + ")"
        pat = pat[:start] + replacement + pat[end:]
    return pat


# --------------------------------------------------------------------------
# Structural generation from a regex AST
# --------------------------------------------------------------------------

class Unsupported(Exception):
    pass


# A few published patterns backtrack catastrophically, e.g. Palo Alto NGFW's
#   ,THREAT,([^,]{0,2000}.){55}({host}[^,]{1,2000}),
# Splitting a subject across 55 variable-length groups is astronomically
# ambiguous, and CPython's `re` does not check signals while matching, so such
# a pattern cannot be interrupted once started. Detect the shape statically.
#
# The outer threshold is deliberately high (20) so that merely nested-but-bounded
# patterns like ("[^,]+,){0,10} -- common and empirically fast, because literal
# anchors constrain them -- are not rejected.
REDOS_OUTER_REPEATS = 20
REDOS_INNER_REPEATS = 8


def _subtrees(op, av):
    if op is sc.SUBPATTERN:
        return [av[3]]
    if op is sc.BRANCH:
        return list(av[1])
    if op in (sc.MAX_REPEAT, sc.MIN_REPEAT):
        return [av[2]]
    if op in (sc.ASSERT, sc.ASSERT_NOT):
        return [av[1]]
    if getattr(sc, "ATOMIC_GROUP", None) is not None and op is sc.ATOMIC_GROUP:
        return [av]
    return []


def _has_large_repeat(seq):
    for op, av in seq:
        if op in (sc.MAX_REPEAT, sc.MIN_REPEAT):
            _lo, hi, _sub = av
            if hi is sc.MAXREPEAT or hi > REDOS_INNER_REPEATS:
                return True
        if any(_has_large_repeat(s) for s in _subtrees(op, av)):
            return True
    return False


def redos_risk(pattern):
    """True if `pattern` has a nested-quantifier shape that may not terminate."""
    try:
        parsed = sre_parse.parse(pattern)
    except (re.error, RuntimeError, OverflowError):
        return False
    return _walk_risk(parsed)


def _walk_risk(seq):
    for op, av in seq:
        if op in (sc.MAX_REPEAT, sc.MIN_REPEAT):
            _lo, hi, sub = av
            outer = hi is sc.MAXREPEAT or hi >= REDOS_OUTER_REPEATS
            if outer and _has_large_repeat(sub):
                return True
        if any(_walk_risk(s) for s in _subtrees(op, av)):
            return True
    return False


def generate(pattern):
    """Emit one concrete string matching `pattern` (lookarounds approximated)."""
    parsed = sre_parse.parse(pattern)
    refs = {}
    return _emit(parsed, refs, "")


def _emit(seq, refs, tail):
    """Emit `seq`. `tail` is the last character emitted so far, which lets
    optional-whitespace decisions depend on context (a space after ':' reads
    like real JSON; a space before a closing quote does not)."""
    out = []
    for op, av in seq:
        piece = _emit_node(op, av, refs, tail)
        out.append(piece)
        if piece:
            tail = piece[-1]
    return "".join(out)


def _emit_node(op, av, refs, tail):
    if op is sc.LITERAL:
        return chr(av)
    if op is sc.NOT_LITERAL:
        return next(c for c in SAFE_POOL if c != chr(av))
    if op is sc.ANY:
        return "x"
    if op is sc.IN:
        return _pick_from_class(av)
    if op is sc.AT:
        return ""
    if op in (sc.ASSERT, sc.ASSERT_NOT):
        # Not regular. Emit nothing and let verification catch a miss.
        return ""
    if op is sc.SUBPATTERN:
        group, _add, _del, sub = av
        text = _emit(sub, refs, tail)
        if group:
            refs[group] = text
        return text
    if op is sc.GROUPREF:
        return refs.get(av, "")
    if op is sc.GROUPREF_EXISTS:
        _cond, yes, no = av
        return _emit(yes if yes else (no or []), refs, tail)
    if op is sc.BRANCH:
        _, branches = av
        return _pick_branch(branches, refs, tail)
    if op in (sc.MAX_REPEAT, sc.MIN_REPEAT):
        lo, hi, sub = av
        return _emit_repeat(lo, hi, sub, refs, tail)
    if getattr(sc, "ATOMIC_GROUP", None) is not None and op is sc.ATOMIC_GROUP:
        return _emit(av, refs, tail)
    if getattr(sc, "POSSESSIVE_REPEAT", None) is not None and op is sc.POSSESSIVE_REPEAT:
        lo, hi, sub = av
        return _emit_repeat(lo, hi, sub, refs, tail)
    raise Unsupported(str(op))


def _pick_branch(branches, refs, tail):
    """Pick an alternative.

    A branch carrying a capture group is the one the parser actually wants to
    extract from, so it wins. Otherwise the *shortest* rendering wins, including
    the empty one: these patterns commonly end with an alternation like
    (\\s{1,100}\\w+=|\\s{0,100}$) whose second branch is just an anchor, and
    preferring non-empty output there emits meaningless "aaaaaa=" scaffolding.
    """
    rendered = []
    for b in branches:
        try:
            rendered.append((b, _emit(b, refs, tail)))
        except Unsupported:
            continue
    if not rendered:
        return ""
    with_groups = [(b, t) for b, t in rendered if t and _has_group(b)]
    if with_groups:
        return with_groups[0][1]
    if BRANCH_POLICY == "content":
        for _b, text in rendered:
            if text:
                return text
        return rendered[0][1]
    return min(rendered, key=lambda bt: len(bt[1]))[1]


def _has_group(seq):
    for op, av in seq:
        if op is sc.SUBPATTERN and av[0]:
            return True
        if op is sc.BRANCH and any(_has_group(b) for b in av[1]):
            return True
        if op in (sc.MAX_REPEAT, sc.MIN_REPEAT) and _has_group(av[2]):
            return True
        if op is sc.SUBPATTERN and _has_group(av[3]):
            return True
    return False


def _emit_repeat(lo, hi, sub, refs, tail):
    one = _emit(sub, refs, tail)
    if not one:
        return ""
    if lo == 0 and one.isspace():
        # Optional whitespace. A single space after a separator reads like real
        # log text; anywhere else (e.g. just before a closing quote) emit none.
        return " " if tail in ":,=|;" else ""
    single_char = len(sub) == 1 and sub[0][0] in (sc.IN, sc.ANY, sc.NOT_LITERAL)
    if lo == 0 and single_char and _is_wide(sub[0]) and not FILL_OPTIONAL:
        # An *optional* wide span: the pattern permits zero characters, so emit
        # zero. Filling it produced scaffolding with no delimiter jammed against
        # a real value -- `\Wsuser=[^=]{0,2000}?(({user_email}...))` came out as
        # "suser=FILLMEjdeslauriers@corp.example.com", which reads as corrupt
        # and leaves a human unsure whether to delete or replace the token.
        return ""
    if single_char and hi > lo:
        # A *required* wide class with room to grow: emit a visible placeholder
        # rather than the bare minimum, which would yield 1-character values.
        if _is_wide(sub[0]):
            filled = _fill_text(sub[0], lo, hi)
            if filled is not None:
                return filled
            target = min(hi, max(lo, BROAD_TARGET_LEN))
        else:
            target = max(lo, 1)
    elif lo == 0:
        target = 0
    else:
        target = lo
    target = min(target, 24)
    if target == 0:
        return ""
    return "".join(_emit(sub, refs, tail) for _ in range(target)) if target > 1 else one


FILL_TOKEN = "FILLME"

# Filler for a *required* span sits wherever the pattern demands it, which is
# often flush against a literal or a real captured value -- a pattern like
# `[^"]{1,2000}?({user}...)` leaves no room for a separator, and no separator
# can be invented because the character class may forbid it. So make the token
# self-delimiting instead: angle brackets show a human exactly where it starts
# and ends, so they can tell "delete this" from "replace this". Tried in order;
# the bracketed form is used whenever the character class permits it.
# Ordered most- to least-preferred. Brackets read best, but many classes forbid
# punctuation; `_` is a word character so it covers \w-style classes, and the
# bare token is the last resort.
FILL_TOKENS = ("<FILLME>", "[FILLME]", "_FILLME_", "-FILLME-", ".FILLME.", "FILLME")


def _allows(node, ch):
    """True if a single-character node can match `ch`."""
    op, av = node
    if op is sc.ANY:
        return ch != "\n"
    if op is sc.NOT_LITERAL:
        return ch != chr(av)
    if op is not sc.IN:
        return False
    negate = any(o is sc.NEGATE for o, _ in av)
    hit = False
    for o, a in av:
        if o is sc.LITERAL and chr(a) == ch:
            hit = True
        elif o is sc.RANGE and a[0] <= ord(ch) <= a[1]:
            hit = True
        elif o is sc.CATEGORY:
            if a is sc.CATEGORY_DIGIT and ch.isdigit():
                hit = True
            elif a is sc.CATEGORY_NOT_DIGIT and not ch.isdigit():
                hit = True
            elif a is sc.CATEGORY_WORD and (ch.isalnum() or ch == "_"):
                hit = True
            elif a is sc.CATEGORY_NOT_WORD and not (ch.isalnum() or ch == "_"):
                hit = True
            elif a is sc.CATEGORY_SPACE and ch.isspace():
                hit = True
            elif a is sc.CATEGORY_NOT_SPACE and not ch.isspace():
                hit = True
    return (not hit) if negate else hit


def _fill_text(node, lo, hi):
    """Filler for an uncaptured wide class.

    The parser constrains this position but says nothing about its contents, so
    no tool can recover it. Emitting a recognisable token rather than a repeated
    letter means the human finishing the sample can see exactly what to replace
    -- and it still satisfies the pattern, so the sample stays valid meanwhile.

    Returns None if no token fits the span's length bounds or character class,
    leaving the caller to fall back to repeating a legal character.
    """
    for token in FILL_TOKENS:
        if lo <= len(token) <= hi and all(_allows(node, c) for c in token):
            return token
    return None


def _is_wide(node):
    op, av = node
    if op is sc.ANY:
        return True
    if op is sc.NOT_LITERAL:
        return True
    if op is sc.IN:
        if any(o is sc.NEGATE for o, _ in av):
            return True
        for o, a in av:
            if o is sc.CATEGORY and a in (sc.CATEGORY_WORD, sc.CATEGORY_NOT_SPACE):
                return True
            if o is sc.RANGE and a[1] - a[0] > 8:
                return True
    return False


_CATEGORY_PICK = {
    sc.CATEGORY_DIGIT: "4",
    sc.CATEGORY_NOT_DIGIT: "a",
    sc.CATEGORY_WORD: "a",
    # \W is overwhelmingly used as a field separator in these parsers
    # (e.g. \Wsuser=, \Wdvc=), so a space reads far better than punctuation.
    sc.CATEGORY_NOT_WORD: " ",
    sc.CATEGORY_SPACE: " ",
    sc.CATEGORY_NOT_SPACE: "a",
}


def _pick_from_class(items):
    negate = any(op is sc.NEGATE for op, _ in items)
    if negate:
        banned = set()
        for op, av in items:
            if op is sc.LITERAL:
                banned.add(chr(av))
            elif op is sc.RANGE:
                banned.update(chr(c) for c in range(av[0], av[1] + 1))
            elif op is sc.CATEGORY:
                ch = _CATEGORY_PICK.get(av)
                if av is sc.CATEGORY_SPACE:
                    banned.update(" \t\r\n\f\v")
                elif av is sc.CATEGORY_DIGIT:
                    banned.update(string.digits)
                elif av is sc.CATEGORY_WORD:
                    banned.update(string.ascii_letters + string.digits + "_")
                elif ch:
                    banned.add(ch)
        # A class that excludes all word characters is acting as a separator;
        # prefer a space over punctuation there.
        if " " not in banned and all(c in banned for c in "abz049_"):
            return " "
        for c in SAFE_POOL + "-_.":
            if c not in banned:
                return c
        for c in map(chr, range(33, 127)):
            if c not in banned:
                return c
        return "x"
    # Positive class: prefer an alphanumeric member for readability.
    picks = []
    for op, av in items:
        if op is sc.LITERAL:
            picks.append(chr(av))
        elif op is sc.RANGE:
            picks.extend(chr(c) for c in range(av[0], min(av[1], av[0] + 64) + 1))
        elif op is sc.CATEGORY:
            ch = _CATEGORY_PICK.get(av)
            if ch:
                picks.append(ch)
    for c in picks:
        if c.isalnum():
            return c
    return picks[0] if picks else "x"


# --------------------------------------------------------------------------
# Fragment synthesis
# --------------------------------------------------------------------------

def synth_fragment(field_pattern, time_format=None, variant=0):
    """Build one concrete substring satisfying a single field regex.

    Returns (fragment, captures) or (None, reason) on failure.
    """
    pat = field_pattern.strip()
    if not pat:
        return None, "empty"
    if redos_risk(strip_names(pat)):
        return None, "redos risk (nested quantifier)"
    try:
        subbed, chosen = substitute_semantics(pat, time_format, variant)
    except Exception as e:  # noqa: BLE001 - tolerate malformed published regexes
        return None, f"substitute: {e}"
    try:
        frag = generate(subbed)
    except Unsupported as e:
        return None, f"unsupported node {e}"
    except re.error as e:
        return None, f"regex error: {e}"
    except Exception as e:  # noqa: BLE001
        return None, f"generate: {e}"
    return frag, chosen
