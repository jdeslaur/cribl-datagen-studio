# Sample data: `asa-aaa-cef-vpn-start`

- **Vendor / Product**: Cisco / Adaptive Security Appliance
- **Data type**: `vpn-start`
- **Time format**: `epoch`
- **Collected via (Lms)**: ArcSight
- **Detected wire format**: cef
- **Events generated**: 10
- **Source parser**: `vendor-data/Content-Doc/DataSources/Cisco/Adaptive_Security_Appliance/Ps/pC_asaaaacefvpnstart.md`

## Verification

- Conditions satisfied: **3/3**
- Field regexes matched: **7/7** (100%)

Every line in the datagen file was checked against this parser's own
patterns, so the fields below are what it will actually extract.

## Fields this parser extracts

| Field | Example value | Where it came from |
|---|---|---|
| `dest_ip` | `10.9.33.8` | generated (known field type) |
| `eventtime` | `20261027143210` | generated (structural) |
| `host` | `4.4.4.4` | generated (known field type) |
| `src_translated_ip` | `10.4.17.22` | generated (structural) |
| `time` | `20261027143210` | generated (known field type) |
| `user` | `jdeslauriers` | generated (known field type) |

## Needs a human

A capture group states that *something* occupies a position, never
what it was, so these tokens cannot be recovered from the parser and
are safe to overwrite — the surrounding structure is what matters.

- `FILLME` — **10 total, 1 per event.**
  Positional fields the parser skips over (often CEF/LEEF header slots,
  or text between two anchored keys). Replace with realistic values for
  the format. A find-and-replace across the file is usually enough.
  The token is wrapped in whatever delimiter the surrounding character
  class permits — `<FILLME>`, `_FILLME_`, `[FILLME]` —
  so you can always see where it starts and ends, even when it sits
  flush against a real value.

## Do not change

These substrings are `Conditions` — plain substring checks the parser
requires. Remove one and the parser stops matching the event entirely.

- `CEF:`
- `|CISCO|FWSM|`
- `|Authentication succeeded|`

## Feeding this into Cribl

The datagen file is raw events, one per line, in this source's native
format — no wrapper object. Point a Datagen source at it and each line
is replayed as one event.
