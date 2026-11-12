"""Structure-aware assembly for JSON-format parser definitions.

The fragment-concatenation approach produces valid output for flat formats (CEF,
key=value, syslog) but fails for parsers that reach *across* nested JSON, e.g.

    "userIdentity":\\{("[^,]+,){0,10}"type"\\\\?:\\s{0,100}\\\\?"({user_type}[^"]{1,2000}?)
    "userIdentity".{1,2000}?"type":"(user|User|IAMUser)".{1,2000}?"userName"\\\\?:...

Concatenating those yields wildcard filler and unbalanced braces. Instead, derive
a *key path* per capture group and build a real object tree.

Path inference, from the pattern text alone (so wildcards contribute nothing):

  - a quoted literal followed by ':' then '{'   -> a parent key
  - a quoted literal followed by a '.' wildcard -> a parent key (used as a
    structural landmark, as in the "userIdentity".{1,2000}?"type" form)
  - a quoted literal followed by ':' otherwise  -> a leaf key
  - the leaf key for a capture group is the nearest preceding leaf key; its
    ancestors are the parent keys that precede it
"""
import json
import re

# A quoted literal that looks like a JSON key. The pattern text may wrap the
# quotes in regex noise: \\?" (optional literal backslash, for stringified
# JSON) and "{1,20} (a quantified quote).
_KEY = re.compile(r'(?:\\\\\?)?"([A-Za-z_][A-Za-z0-9_.\- ]{0,60}?)(?:\\\\\?)?"(?:\{\d+(?:,\d+)?\})?')

# Regex noise that can sit between a key and its colon.
_NOISE = r'(?:\\s\{\d+(?:,\d+)?\}|\\\\\?|\{\d+(?:,\d+)?\}|\s|\?)*'
_COLON = re.compile(_NOISE + r":")
_AFTER_COLON_BRACE = re.compile(_NOISE + r":" + _NOISE + r"\\?\{")
_AFTER_WILDCARD = re.compile(r"\.(?:\{\d+(?:,\d+)?\}\??|\+\??|\*\??)")

# A literal value assigned to a key, with no capture group involved, e.g.
#   "eventName":"CreateLoginProfile"
_LITERAL_VALUE = re.compile(
    r'(?:\\\\\?)?"([A-Za-z_][A-Za-z0-9_.\-]{0,60}?)(?:\\\\\?)?"(?:\{\d+(?:,\d+)?\})?'
    + _NOISE
    + r":"
    + _NOISE
    + r'(?:\\\\\?)?"(?:\{\d+(?:,\d+)?\})?([A-Za-z0-9_.\-/ ]{1,80}?)(?:\\\\\?)?"'
)


_IDENT = r"[A-Za-z_][A-Za-z0-9_.\- ]{0,60}?"
_BARE = r"[A-Za-z_][A-Za-z0-9_]{2,60}"
_Q = r'(?:\\\\\?)?"'  # a quote, optionally preceded by an escaped backslash
_QUANT = r"(?:\{\d+(?:,\d+)?\}\??)?"  # a quantifier on that quote
_WILD = r"\.(?:\{\d+(?:,\d+)?\}\??|\+\??|\*\??)"

# Ordered: the first rule that claims a position wins. A wildcard can swallow
# one of a key's quotes, so the last two rules recognise keys that are missing
# their opening or closing quote in the pattern text -- as in
#   "{1,20}responseElements.+?userName\\?":
# which names parent `responseElements` and leaf `userName`.
_KEY_RULES = [
    (re.compile(_Q + _QUANT + "(" + _IDENT + ")" + _Q + _QUANT + _NOISE + ":" + _NOISE + r"\\?\{"), "parent"),
    (re.compile(_Q + _QUANT + "(" + _IDENT + ")" + _Q + _QUANT + _WILD), "parent"),
    (re.compile(_Q + _QUANT + "(" + _IDENT + ")" + _Q + _QUANT + _NOISE + ":"), "leaf"),
    (re.compile('"' + _QUANT + "(" + _BARE + ")" + _WILD), "parent"),
    (re.compile("(" + _BARE + ")" + _Q + _QUANT + _NOISE + ":"), "leaf"),
]


def _keys_in(pattern):
    """Return [(pos, key, role)] where role is 'parent' or 'leaf'."""
    claimed = {}
    for rule, role in _KEY_RULES:
        for m in rule.finditer(pattern):
            pos = m.start(1)
            if pos not in claimed:
                claimed[pos] = (pos, m.group(1).strip(), role)
    return [claimed[p] for p in sorted(claimed)]


def path_for(pattern, group_start):
    """Key path for a capture group starting at `group_start` in `pattern`."""
    keys = _keys_in(pattern)
    before = [k for k in keys if k[0] < group_start]
    if not before:
        return None
    leaf = None
    for pos, key, role in reversed(before):
        if role == "leaf":
            leaf = (pos, key)
            break
    if leaf is None:
        # Only landmark keys precede the group; treat the last as the leaf.
        return (before[-1][1],)
    parents = [key for pos, key, role in before if role == "parent" and pos < leaf[0]]
    return tuple(parents + [leaf[1]])


def literal_members(pattern):
    """Key paths whose value is pinned to a literal by the pattern itself."""
    out = []
    for m in _LITERAL_VALUE.finditer(pattern):
        value = m.group(2).strip()
        if not value or value.startswith("\\"):
            continue
        p = path_for(pattern, m.end())
        # path_for looks *backwards*; for a literal the key is the match itself.
        keys = _keys_in(pattern)
        parents = [k for pos, k, role in keys if role == "parent" and pos < m.start()]
        out.append((tuple(parents + [m.group(1)]), value))
    return out


def insert(tree, path, value, force=False):
    """Insert value at path.

    First write wins unless `force`: earlier patterns in a parser (the base
    template's) tend to be the more specific ones, and a later alternation
    branch targeting the same key would otherwise overwrite a good value with a
    worse one. Conditions pass force=True because they are authoritative.
    Dicts are never clobbered by scalars.
    """
    node = tree
    for key in path[:-1]:
        nxt = node.get(key)
        if not isinstance(nxt, dict):
            nxt = {}
            node[key] = nxt
        node = nxt
    leaf = path[-1]
    if leaf in node and (isinstance(node[leaf], dict) or not force):
        return
    node[leaf] = value


def coerce(value):
    """Render a string value as the JSON type it looks like."""
    if value in ("true", "false"):
        return value == "true"
    if value == "null":
        return None
    if re.fullmatch(r"-?\d{1,15}", value):
        return int(value)
    return value


SEPARATOR_STYLES = [
    (",", ":"),       # compact; required by patterns like "userIdentity":\{
    (",", ": "),      # one space after colon; required by literal-space patterns
    (", ", ": "),     # fully spaced
]


def serialize(tree, style):
    return json.dumps(tree, separators=style, ensure_ascii=False)


def condition_members(conditions):
    """Members derivable from Conditions.

    Conditions are the most informative part of a parser config: some pin an
    exact key/value pair, e.g. ""eventName":"CreateLoginProfile"", which is real
    recovered data rather than a placeholder.

    Returns (pinned, keys_only) where pinned is [(path, value, condition)] and
    keys_only is [(path, condition)] -- the latter naming a key whose value the
    config never reveals.
    """
    pinned, keys_only = [], []
    for cond in conditions:
        c = cond.strip()
        m = re.fullmatch(r'"([A-Za-z_][A-Za-z0-9_.\-]*)"\s*:\s*"([^"]*)"', c)
        if m:
            pinned.append(((m.group(1),), m.group(2), cond))
            continue
        m = re.fullmatch(r'"([A-Za-z_][A-Za-z0-9_.\-]*)"\s*:\s*([A-Za-z0-9_.\-]+)', c)
        if m:
            pinned.append(((m.group(1),), m.group(2), cond))
            continue
        m = re.fullmatch(r'"([A-Za-z_][A-Za-z0-9_.\-]*)"\s*:\s*', c)
        if m:
            keys_only.append(((m.group(1),), cond))
    return pinned, keys_only
