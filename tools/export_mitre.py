"""Export technique/use-case mappings and product categories for scenarios.

Usage: python3 -I export_mitre.py [<DataSources-dir>] <out-dir>
       CORPUS_DIR=<dir> python3 -I export_mitre.py <out-dir>

Writes <out>/mitre.json:

  techniques  id -> { name, parsers[] }
  useCases    slug -> { parsers[] }
  parsers     name -> { techniques[], useCases[] }
  products    "Vendor/Product" -> { category, dataTypes[] }

Two separate extractions:

1. **Technique and use-case mapping**, read from the `ds_*.md` summary tables,
   which link a use case and its MITRE techniques to the parsers that feed it:

     | [Use Case](../UseCases/uc_x.md) | type<br> ↳[parser](Ps/pC_x.md) | T1078 - Valid Accounts<br> | ... |

   This is the vendor's own mapping, so scenarios built on it are grounded
   rather than invented.

2. **Product category**, which the corpus does not state and which has to be
   derived. A scenario that fires an alert from two different EDRs reads as an
   implausible estate, so the scenario runner needs to allow at most one
   product per category. The signal is each product's *dataType profile*:
   `process-created`/`registry-write` means endpoint, `app-login`/
   `authentication-*` means identity, and so on. `dataType` alone is not
   enough -- `alert` is emitted by endpoint and email security alike -- so
   categories are scored across the whole profile rather than per parser.
"""
import json
import os
import re
import sys
from collections import Counter, defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from corpus_dir import resolve  # noqa: E402
from parser_config import iter_parsers, scrub  # noqa: E402

PARSER_LINK = re.compile(r"↳\[([^\]]+)\]\(Ps/")
TTP = re.compile(r"\b(T\d{4}(?:\.\d{3})?)\b")
TTP_NAMED = re.compile(r"\b(T\d{4}(?:\.\d{3})?)\s*-\s*([^<|]+)")
USE_CASE = re.compile(r"uc_([a-z_]+)\.md")

# dataTypes that characterise a product category. Scored by how many of a
# product's parsers emit them; the highest-scoring category wins.
CATEGORY_SIGNALS = {
    "endpoint": {
        "process-created", "process-alert", "process-network", "process-ended",
        "registry-write", "registry-delete", "file-write", "file-delete",
        "usb-activity", "file-alert", "local-logon", "osx-local-logon",
        "service-install",
        "scheduled-task", "driver-load", "memory-alert",
    },
    "identity": {
        "app-login", "failed-app-login", "authentication-successful",
        "authentication-failed", "authentication-attempt", "nac-logon",
        "nac-failed-logon", "password-change", "remote-logon", "ssh-login",
        "account-created", "account-deleted", "group-membership",
        "mfa-activity", "database-login", "windows-privileged-access",
        "privileged-access", "privileged-object-access", "account-switch",
        "account-lockout", "account-password-reset",
    },
    "network": {
        "network-connection", "network-alert", "netflow-connection",
        "network-connection-failed", "network-connection-successful",
        "dns-response", "dns-query", "dhcp", "firewall-activity",
    },
    "vpn": {"vpn-start", "vpn-end", "vpn-login", "vpn-user", "vpn-activity"},
    # `dlp-email-alert` is a DLP finding that happens to travel by mail, and is
    # emitted by both DLP suites and email-security gateways. Scoring it as
    # email made Forcepoint DLP come out as an email product, so it counts
    # toward dlp and email is settled by the product name instead.
    "email": {"email-activity", "email-alert"},
    "dlp": {"dlp-alert", "dlp-activity", "dlp-email-alert"},
    "web": {"web-activity", "proxy-activity", "url-activity"},
    "physical": {"physical-access", "badge-access"},
    "database": {"database-query", "database-activity"},
    "print": {"print-activity"},
}

# Cloud platforms are identified by dataType prefix rather than exact value.
CLOUD_PREFIXES = ("aws-", "gcp-", "azure-", "o365-", "office365-", "ms365-")

# Product-name evidence. A product literally called "Secure Email" or "DLP" is
# stronger evidence of its category than its mix of event types, so a name hint
# is decisive where it matches. Hints are matched on word boundaries: loose
# substrings like "ips" would hit "Equips" and were removed for that reason.
NAME_HINTS = {
    "endpoint": ("edr", "xdr", "endpoint", "falcon", "carbon black", "sentinelone",
                 "singularity", "defender atp", "cylance", "traps"),
    "identity": ("okta", "duo", "idp", "identity", "active directory", "ldap",
                 "radius", "tacacs", "sso", "iam", "privilege", "privileged",
                 "pam", "beyondtrust", "cyberark"),
    "network": ("firewall", "ngfw", "fortigate", "asa", "firepower", "netflow"),
    "vpn": ("vpn", "globalprotect", "anyconnect", "pulse secure"),
    "email": ("email", "exchange", "mimecast", "proofpoint", "abnormal",
              "ironport", "mail"),
    "dlp": ("dlp", "insider threat", "casb"),
    "web": ("proxy", "web security", "web gateway", "web appliance",
            "zscaler internet"),
    "cloud": ("aws", "azure", "gcp", "google cloud", "office 365", "o365",
              "cloudtrail"),
}

_WORD = re.compile(r"[a-z0-9]+")


def _name_category(product_key):
    """Category implied by the product/vendor name, or None.

    The *most specific* matching hint wins, measured by hint length. Returning
    the first match in dict order made "Cisco/IronPort_Web_Security" an email
    product, because the vendor hint `ironport` was tested before the more
    specific `web security`.
    """
    words = _WORD.findall(product_key.lower().replace("_", " "))
    text = " ".join(words)
    best = None
    for cat, hints in NAME_HINTS.items():
        for h in hints:
            # Multi-word hints match as a phrase; single words on a boundary.
            if (" " in h and h in text) or (" " not in h and h in words):
                if best is None or len(h) > best[0]:
                    best = (len(h), cat)
    return best[1] if best else None


def categorize(product_key, data_types):
    """Best-guess category for a product: name evidence first, then profile."""
    named = _name_category(product_key)
    if named:
        return named
    scores = Counter()
    for dt, n in data_types.items():
        if not dt:
            continue
        if dt.startswith(CLOUD_PREFIXES):
            scores["cloud"] += n
        for cat, signals in CATEGORY_SIGNALS.items():
            if dt in signals:
                scores[cat] += n
    if scores:
        return scores.most_common(1)[0][0]
    return "other"


def main():
    src = resolve(sys.argv[1] if len(sys.argv) > 2 else None)
    out = sys.argv[-1]
    os.makedirs(out, exist_ok=True)

    technique_names = {}
    ttp_parsers = defaultdict(set)
    uc_parsers = defaultdict(set)

    # ds_*.md sits one level above the Ps/ directory it references.
    import pathlib
    for f in pathlib.Path(src).glob("*/*/ds_*.md"):
        for line in f.read_text(errors="replace").splitlines():
            if not line.startswith("|") or "↳" not in line:
                continue
            parsers = [scrub(p) for p in PARSER_LINK.findall(line)]
            if not parsers:
                continue
            for tid, tname in TTP_NAMED.findall(line):
                technique_names.setdefault(tid, scrub(tname.strip()))
            for tid in TTP.findall(line):
                ttp_parsers[tid].update(parsers)
            for uc in USE_CASE.findall(line):
                uc_parsers[uc].update(parsers)

    # Product categories, from the parser definitions themselves.
    product_types = defaultdict(Counter)
    parser_product = {}
    for p in iter_parsers(src):
        parts = os.path.normpath(p.path).split(os.sep)
        try:
            i = parts.index("DataSources")
            key = f"{scrub(parts[i + 1])}/{scrub(parts[i + 2])}"
        except (ValueError, IndexError):
            key = "Unknown/Unknown"
        product_types[key][p.data_type] += 1
        parser_product[p.name] = key

    products = {
        key: {
            "category": categorize(key, dts),
            "dataTypes": sorted(d for d in dts if d),
            # How thoroughly the corpus models this product. Used to prefer a
            # representative product over an obscure one when several could
            # serve the same role.
            "nParsers": sum(dts.values()),
        }
        for key, dts in product_types.items()
    }

    # Invert, keeping only parsers that actually exist in the definition corpus:
    # the ds_ tables occasionally reference names that no longer resolve.
    known = set(parser_product)
    by_parser = defaultdict(lambda: {"techniques": set(), "useCases": set()})
    for tid, names in ttp_parsers.items():
        for n in names & known:
            by_parser[n]["techniques"].add(tid)
    for uc, names in uc_parsers.items():
        for n in names & known:
            by_parser[n]["useCases"].add(uc)

    payload = {
        "techniques": {
            tid: {
                "name": technique_names.get(tid, ""),
                "parsers": sorted(ttp_parsers[tid] & known),
            }
            for tid in sorted(ttp_parsers)
        },
        "useCases": {
            uc: {"parsers": sorted(uc_parsers[uc] & known)} for uc in sorted(uc_parsers)
        },
        "parsers": {
            n: {
                "techniques": sorted(v["techniques"]),
                "useCases": sorted(v["useCases"]),
                "product": parser_product[n],
                "category": products[parser_product[n]]["category"],
            }
            for n, v in sorted(by_parser.items())
        },
        "products": dict(sorted(products.items())),
    }

    path = os.path.join(out, "mitre.json")
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, separators=(",", ":"), ensure_ascii=False)

    cats = Counter(v["category"] for v in products.values())
    dangling = sum(len(v - known) for v in ttp_parsers.values())
    print(f"techniques            : {len(payload['techniques'])}")
    print(f"use cases             : {len(payload['useCases'])}")
    print(f"parsers mapped        : {len(payload['parsers'])} of {len(known)} "
          f"({100 * len(payload['parsers']) / max(len(known), 1):.1f}%)")
    print(f"products categorized  : {len(products)}")
    print(f"dangling ds_ refs     : {dangling} (names not in the definition corpus)")
    print(f"size                  : {os.path.getsize(path) / 1024:.0f} KB")
    print("\ncategories:")
    for c, n in cats.most_common():
        print(f"   {c:<12} {n:>4} products")


if __name__ == "__main__":
    sys.exit(main())
