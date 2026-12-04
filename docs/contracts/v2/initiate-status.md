# v2 contract: initiate and status

**Status: DRAFT.** Anything not agreed is marked **open**. Open questions for GrantsUI and CRM support are raised only through FLS1-261 and recorded in its decision list (Confluence, SFD space).

Part of the FLS1-255 contract work. This document defines the contract only; no v2 endpoint is built yet. v1 does not change. Submission, deletion and reopening are defined separately (FLS1-262, FLS1-246, FLS1-265) and are referred to here only where initiate and status depend on them.

All values in the examples are made up.

## Common rules

- Authentication: bearer JWT, as v1. GrantsUI uses its own Cognito client ID.
- Error bodies use the v1 shape: `{ "statusCode", "error", "message" }`. Validation errors also carry `validation` (`source`, `keys`). Messages never contain a CRN.
- One application has one `submissionId` (UUID v4), sent on every initiate. An application has many uploads; each initiate creates one upload.
- SFD checks that the SBI matches the application's SBI. SFD does **not** check that `reference` or `crn` match between uploads of one application; each CRN is passed on as received.

## Initiate

`POST /api/v2/uploader/initiate`

### Request

| Field | Type | Required | Rule |
|---|---|---|---|
| `submissionId` | string | yes | UUID v4. Same value on every upload of the application. |
| `sbi` | integer | yes | 9 digits, as v1. |
| `crn` | integer | yes | 10 digits, as v1. The signed in user's CRN. |
| `reference` | string | yes | Application reference number. 1 to 170 characters. Same on every upload. |
| `service` | string | yes | Must be `grants-ui`. v2 accepts no other value. |
| `uosr` | string | **open** | Object storage reference. Whether it is set per upload or per application is open (FLS1-255 change 6). |
| `type` | string | yes (proposed) | Document type, validated against the configured list. Until GrantsUI names its types, tests use one assumed type. **Open.** |
| `redirect` | string | yes (proposed) | Relative URL starting with `/`; required by CDP Uploader as in v1. **Open**: confirm GrantsUI sends it. |
| `frn` | integer | **open** | Not required in v2 unless GrantsUI confirms it has one for every application. |

The body is flat (no `metadata` wrapper). Unknown fields are rejected. A client-supplied `journeyId` is rejected, as in v1.

`v1` fields kept: `sbi`, `crn`, `redirect`, `type`. Fields changed: `submissionId` (UUID v4 only), `reference` (170 character limit), `service` (`grants-ui` only).

### Response

`200 OK`

```json
{
  "data": {
    "uploadId": "9fcaabe5-77ec-44db-8356-3a6e8dc51b13",
    "uploadUrl": "https://cdp-uploader.test.cdp-int.defra.cloud/upload-and-scan/9fcaabe5-77ec-44db-8356-3a6e8dc51b13",
    "statusUrl": "/api/v2/uploader/status/9fcaabe5-77ec-44db-8356-3a6e8dc51b13"
  }
}
```

### Status codes and errors

| Code | When | Example `message` |
|---|---|---|
| 200 | Upload session created. | |
| 400 | Invalid body: `submissionId` not a UUID v4, `reference` empty or over 170 characters, `service` not `grants-ui`, missing or unknown field. Nothing is stored. | `submissionId must be a valid UUID v4` |
| 401 / 403 | Missing, invalid or unauthorised token. | |
| 409 | `submissionId` already exists for a **different SBI**. Nothing is stored. The message does not reveal the other SBI. | `submissionId is not valid for this sbi` |
| 409 | The application is **already submitted**. No further uploads are accepted. | `application already submitted` |
| 502 / 504 | CDP Uploader failed or timed out, as v1. | |
| 503 | The upload session could not be saved, as v1. | |

The two 409 cases are told apart by `message`. A stable machine-readable `code` field is **open** (GrantsUI).

### Repeated requests

- A repeat with the same `submissionId` and SBI, for an application that is not submitted, is normal: it is another upload of the same application. It returns `200` with a new `uploadId`. SFD does not deduplicate; an accidental double send creates two upload sessions. **Open**: whether GrantsUI needs deduplication.
- A repeat with a different `reference` or `crn` is accepted (see common rules).
- An upload session is single use. A repeat never returns an earlier session.

### Reopened applications

A returned application is resubmitted under a new `submissionId` and a new `reference`. Initiate treats it as an ordinary new application. Linking to the previous application (`previous submissionId`, `previousReferenceNumber`) happens through the reopening call (FLS1-262), not initiate. The old `submissionId` stays submitted and is rejected with `409`. **Open**: confirm with FLS1-265 and FLS1-261.

### Examples

Valid:

```
POST /api/v2/uploader/initiate
{
  "submissionId": "550e8400-e29b-41d4-a716-446655440000",
  "sbi": 999000001,
  "crn": 9990000001,
  "reference": "GRANT-2026-0001",
  "service": "grants-ui",
  "type": "CS_Agreement_Evidence",
  "redirect": "/upload-complete"
}
→ 200 (body above)
```

Invalid ID:

```
{ "submissionId": "not-a-uuid", ... }
→ 400 { "statusCode": 400, "error": "Bad Request", "message": "submissionId must be a valid UUID v4",
        "validation": { "source": "payload", "keys": ["submissionId"] } }
```

Same ID, other SBI:

```
{ "submissionId": "550e8400-e29b-41d4-a716-446655440000", "sbi": 999000002, ... }
→ 409 { "statusCode": 409, "error": "Conflict", "message": "submissionId is not valid for this sbi" }
```

Already submitted:

```
→ 409 { "statusCode": 409, "error": "Conflict", "message": "application already submitted" }
```

`service` other than `grants-ui`:

```
{ "service": "fcp-sfd-frontend", ... }
→ 400 { "statusCode": 400, "error": "Bad Request", "message": "service must be grants-ui", ... }
```

## Status

`GET /api/v2/uploader/status/{uploadId}`

`uploadId` must be a UUID v4. The request, the proxying to CDP Uploader, the `form` and `metadata` fields, and the removal of the internal journey id are as v1.

### Response

`200 OK` with `{ "data": { "uploadStatus", "stage", "errors", "form", "metadata" } }`.

| `uploadStatus` | `stage` | Meaning |
|---|---|---|
| `pending` | `scanning` | CDP Uploader is still uploading or scanning. As v1. |
| `pending` | `awaiting-callback` | Scan finished; SFD has not yet saved the callback. As v1. |
| `failure` | `rejected-by-scanner` | At least one file was rejected (for example a virus or wrong type). `errors` lists each file. As v1. |
| `failure` | `rejected-by-processor` | The callback failed validation in SFD. As v1. |
| `failure` | `delivery-failed` | Publishing to CRM failed permanently. As v1. |
| **`held`** | **`held`** | **New.** Every file is scanned clean and SFD has saved the callback with no failure. The file is kept and waiting for submission. Safe to submit. |

v1's `success` / `accepted` is not returned by v2 before submission.

### When `held` appears

`held` appears when all of these are true: CDP Uploader reports `ready`, there are no rejected files, SFD has saved the callback and no failure is recorded, and the application has not been submitted. This is exactly today's condition for v1 `success`; in v2 it is called `held` because nothing is sent to CRM until submission.

`errors` is `null` for `held`.

**Open** (GrantsUI, CRM): what a file reports after submission (`success` / `accepted` is proposed), and whether linked files of a reopened application also report `held`.

### Status codes and errors

| Code | When |
|---|---|
| 200 | Status returned. |
| 400 | `uploadId` is not a UUID v4. |
| 401 / 403 | Token problem. |
| 404 | Unknown `uploadId`. |
| 502 / 504 | CDP Uploader failed or timed out. |

### Examples

Scanning:

```
GET /api/v2/uploader/status/9fcaabe5-77ec-44db-8356-3a6e8dc51b13
→ 200 { "data": { "uploadStatus": "pending", "stage": "scanning", "errors": null,
        "form": { ... }, "metadata": { "submissionId": "550e8400-e29b-41d4-a716-446655440000", ... } } }
```

Rejected:

```
→ 200 { "data": { "uploadStatus": "failure", "stage": "rejected-by-scanner",
        "errors": [ { "field": "evidence.pdf", "errorType": "FILE_TOO_LARGE" } ], ... } }
```

Held:

```
→ 200 { "data": { "uploadStatus": "held", "stage": "held", "errors": null, ... } }
```

## Open items

| Item | Owner | Decision |
|---|---|---|
| `uosr` per upload or per application | FLS1-255 change 6 | open |
| `type` required, and the document types | GrantsUI | open |
| `frn` required in v2 | GrantsUI | open |
| `redirect` required in v2 | GrantsUI | open |
| Machine-readable `code` on 409 errors | GrantsUI | open |
| Deduplication of a double initiate | GrantsUI | open |
| Status of a file after submission; status of linked files | GrantsUI, CRM support | open |
| Resubmission uses a new `submissionId` | FLS1-265 | open (assumed) |
