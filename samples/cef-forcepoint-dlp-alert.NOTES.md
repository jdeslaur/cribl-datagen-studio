# Sample data: `cef-forcepoint-dlp-alert`

- **Vendor / Product**: Forcepoint / Forcepoint DLP
- **Data type**: `dlp-alert`
- **Time format**: `epoch`
- **Collected via (Lms)**: Splunk
- **Detected wire format**: cef
- **Events generated**: 10
- **Source parser**: `vendor-data/Content-Doc/DataSources/Forcepoint/Forcepoint_DLP/Ps/pC_cefforcepointdlpalert.md`

## Verification

- Conditions satisfied: **2/2**
- Field regexes matched: **14/14** (100%)

Every line in the datagen file was checked against this parser's own
patterns, so the fields below are what it will actually extract.

## Fields this parser extracts

| Field | Example value | Where it came from |
|---|---|---|
| `alert_name` | `Suspicious Sign-in` | generated (known field type) |
| `alert_severity` | `high ` | generated (known field type) |
| `alert_type` | `Spam` | generated (known field type) |
| `bytes_num` | `4096` | generated (structural) |
| `bytes_unit` | `4096` | generated (structural) |
| `file_name` | `<FILLME>` | **synthetic — replace** |
| `full_url` | `https://portal.example.com/threats/8f2c1d4a` | generated (known field type) |
| `host` | `0` | generated (known field type) |
| `outcome` | `true` | generated (known field type) |
| `src_host` | `wkstn-4417.corp.example.com` | generated (known field type) |
| `src_ip` | `10.4.17.22` | generated (known field type) |
| `time` | `20261027143210` | generated (known field type) |
| `user` | `jdeslauriers` | generated (known field type) |
| `user_fullname` | `Jordan Deslauriers` | generated (known field type) |
| `web_domain` | `portal.example.com` | generated (known field type) |

## Needs a human

A capture group states that *something* occupies a position, never
what it was, so these tokens cannot be recovered from the parser and
are safe to overwrite — the surrounding structure is what matters.

- `FILLME` — **70 total, 7 per event.**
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

- `|Forcepoint|TRITON AP-DATA`
- `sourceServiceName =`

## Feeding this into Cribl

The datagen file is raw events, one per line, in this source's native
format — no wrapper object. Point a Datagen source at it and each line
is replayed as one event.
