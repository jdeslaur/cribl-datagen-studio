# Sample data: `abnormal-dlp-email-alert`

- **Vendor / Product**: Abnormal Security / Abnormal Security
- **Data type**: `dlp-email-alert`
- **Time format**: `yyyy-MM-dd'T'HH:mm:ssZ`
- **Collected via (Lms)**: Splunk
- **Detected wire format**: json-embedded
- **Events generated**: 10
- **Source parser**: `vendor-data/Content-Doc/DataSources/Abnormal_Security/Abnormal_Security/Ps/pC_abnormaldlpemailalert.md`

## Verification

- Conditions satisfied: **5/5**
- Field regexes matched: **11/11** (100%)
- JSON well-formed: **yes**

Every line in the datagen file was checked against this parser's own
patterns, so the fields below are what it will actually extract.

## Fields this parser extracts

| Field | Example value | Where it came from |
|---|---|---|
| `additional_info` | `https://portal.abnormalsecurity.com/threats/8f2c1d4a-6b19-4e7f-9a30...` | generated (known field type) |
| `alert_id` | `8f2c1d4a-6b19-4e7f-9a30-cc81e5b7d412` | generated (known field type) |
| `event_name` | `Spam` | **recovered** from Conditions |
| `host` | `wkstn-4417.corp.example.com` | generated (known field type) |
| `message_id` | `CAHk9x2mQ7vR@mail.acme-vendor.example.com` | generated (known field type) |
| `outcome` | `true` | generated (known field type) |
| `recipient` | `jdeslauriers@corp.example.com` | generated (known field type) |
| `recipients` | `jdeslauriers@corp.example.com,ap@corp.example.com` | generated (known field type) |
| `sender` | `billing@acme-vendor.example.com` | generated (known field type) |
| `subject` | `Invoice #4471 is overdue` | generated (known field type) |
| `time` | `2026-10-27T14:32:10Z` | generated (known field type) |
| `user_email` | `jdeslauriers@corp.example.com` | generated (known field type) |

## Needs a human

A capture group states that *something* occupies a position, never
what it was, so these tokens cannot be recovered from the parser and
are safe to overwrite — the surrounding structure is what matters.

- `"placeholder"` — **20 total, 2 per event.**
  Keys named only in `Conditions`, so the parser proves the key exists
  but never reveals a value. Consult the vendor's API docs for the real
  shape. The keys themselves are correct and must stay.

## Do not change

These substrings are `Conditions` — plain substring checks the parser
requires. Remove one and the parser stops matching the event entirely.

- `"abx_message_id":`
- `"abx_portal_url":`
- `"attack_type":`
- `"Spam"`
- `"attacked_party":`

## Feeding this into Cribl

The datagen file is raw events, one per line, in this source's native
format — no wrapper object. Point a Datagen source at it and each line
is replayed as one event.
