# Sample data: `aws-createloginprofile-json`

- **Vendor / Product**: Amazon / AWS CloudTrail
- **Data type**: `aws-identity-loginprofile`
- **Time format**: `yyyy-MM-dd'T'HH:mm:ss.SSSSSSZ`
- **Collected via (Lms)**: Direct
- **Detected wire format**: json-embedded
- **Events generated**: 10
- **Source parser**: `vendor-data/Content-Doc/DataSources/Amazon/AWS_CloudTrail/Ps/pC_awscreateloginprofilejson.md`

## Verification

- Conditions satisfied: **2/2**
- Field regexes matched: **19/24** (79%)
- JSON well-formed: **yes**

Every line in the datagen file was checked against this parser's own
patterns, so the fields below are what it will actually extract.

## Fields this parser extracts

| Field | Example value | Where it came from |
|---|---|---|
| `assumed_role_arn` | `arn:aws:sts::123456789012:assumed-role/AdminRole/jdeslauriers` | generated (known field type) |
| `failure_reason` | `AccessDenied` | generated (known field type) |
| `host` | `wkstn-4417.corp.example.com` | generated (known field type) |
| `identity` | `jdeslauriers` | generated (known field type) |
| `log_type` | `AwsApiCall` | **recovered** from Conditions |
| `operation` | `CreateLoginProfile` | generated (known field type) |
| `principal_id` | `AIDAJ4V2EXAMPLEPRINCIPAL` | generated (known field type) |
| `readonly` | `true` | generated (known field type) |
| `region` | `us-east-1` | generated (known field type) |
| `service` | `signin.amazonaws.com` | generated (known field type) |
| `src_ip` | `10.4.17.22` | generated (known field type) |
| `time` | `2026-10-27T14:32:10` | generated (known field type) |
| `user` | `jdeslauriers` | generated (known field type) |
| `user_agent` | `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML...` | generated (known field type) |
| `user_arn` | `arn:aws:iam::123456789012:user/jdeslauriers` | generated (known field type) |
| `user_email` | `jdeslauriers@corp.example.com` | generated (known field type) |
| `user_type` | `IAMUser` | generated (known field type) |
| `vpc` | `vpce-0a1b2c3d4e5f67890` | generated (known field type) |

## Needs a human

Nothing obvious. Values are plausible but invented — swap in real
hostnames, users and IPs from the target environment if the samples
need to look like they came off your own wire.

## Do not change

These substrings are `Conditions` — plain substring checks the parser
requires. Remove one and the parser stops matching the event entirely.

- `AwsApiCall`
- `"eventName":"CreateLoginProfile"`

## Feeding this into Cribl

The datagen file is raw events, one per line, in this source's native
format — no wrapper object. Point a Datagen source at it and each line
is replayed as one event.
