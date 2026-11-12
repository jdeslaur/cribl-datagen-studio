"""Resolve the parser-definition corpus directory.

The corpus is third-party and not vendored into this repository, so its location
is supplied rather than assumed:

  1. an explicit path argument
  2. the CORPUS_DIR environment variable
  3. ./vendor-data/Content-Doc/DataSources, if a local checkout happens to be there

Fails with an actionable message rather than silently producing an empty export.
"""
import os
import sys

DEFAULT = os.path.join("vendor-data", "Content-Doc", "DataSources")


def resolve(explicit=None):
    for candidate in (explicit, os.environ.get("CORPUS_DIR"), DEFAULT):
        if candidate and os.path.isdir(candidate):
            return candidate
    sys.exit(
        "Could not find the parser-definition corpus.\n\n"
        "Set CORPUS_DIR to a directory laid out as <corpus>/<Vendor>/<Product>/Ps/*.md, e.g.\n"
        "    CORPUS_DIR=/path/to/DataSources npm run corpus\n\n"
        f"Tried: explicit argument, $CORPUS_DIR, and ./{DEFAULT}\n"
        "See README, \"Bootstrapping a clone\"."
    )
