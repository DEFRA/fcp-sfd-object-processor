# v2 contract: initiate and status

**Status: DRAFT.** Anything not agreed is marked **open**. Open questions for GrantsUI and CRM support are raised only through FLS1-261 and recorded in its decision list (Confluence, SFD space).

Part of the FLS1-255 contract work. This document defines the contract only; no v2 endpoint is built yet. v1 does not change. Submission, deletion and reopening are defined separately (FLS1-262, FLS1-246, FLS1-265) and are referred to here only where initiate and status depend on them.

Related contracts:

- [submission.md](submission.md): submission (FLS1-258).
- [cancellation.md](cancellation.md) covers unused sessions (FLS1-261).
- [removal.md](removal.md): removal of a document before submission (FLS1-259).
- [crm-event.md](crm-event.md): the CRM document event sent for each released file (FLS1-260).
- [blob.md](blob.md): reading a file through a time-limited link (FLS1-262).

All values in the examples are made up.

## Common rules

- Authentication: bearer JWT, as v1. GrantsUI uses its own Cognito client ID. The v2 routes accept GrantsUI's client ID only, and any other caller receives `403`. GrantsUI's client ID is refused on every v1 route. Decision of 2026-12-16 by the SFD lead developer. Enforcing this needs a change to the auth plugin ([blob.md](blob.md#common-rules)).
- Error bodies use the v1 shape: `{ "statusCode", "error", "message" }`. Validation errors also carry `validation` (`source`, `keys`). Messages never contain a CRN.
- One application has one `submissionId` (UUID v4), sent on every initiate. An application has many uploads; each initiate creates one upload.
- SFD checks that the SBI matches the application's SBI. SFD does **not** check that `reference`, `frn` or `crn` match between uploads of one application. Initiate stores each CRN as received. The CRN sent to CRM is not any upload's CRN: it is the submitter's CRN from submission (FLS1-258), which becomes the application's CRN and is sent on every file released.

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
| `uosr` | string | yes | Object storage reference. Set once per application and sent on every upload. SFD stores it with the file metadata and status data, and does not send it to CRM. Decision of 2026-12-08, agreed by GrantsUI. |
| `type` | string | yes (proposed) | Document type, validated against the configured list. Until GrantsUI names its types, tests use one assumed type. **Open.** |
| `redirect` | string | **yes, required** | Relative path matching the v1 rule `^\/(?!\/)[^\s]*$`: it must start with a single `/`, reject protocol-relative values such as `//example.com`, and contain no whitespace. Required by CDP Uploader. |
| `frn` | integer | yes | Firm Reference Number (FRN), exactly 10 digits, as v1. Required on every initiate, as in v1, and sent to CRM as `data.frn`. CRM does not use it to find the organisation, which it finds from the SBI. Decision of 2026-12-16. GrantsUI confirmed that it can send it. |

The body is flat (no `metadata` wrapper). Unknown fields are rejected. A client-supplied `journeyId` is rejected, as in v1.

`v1` fields kept: `sbi`, `crn`, `frn`, `redirect`, `type`. Fields changed: `submissionId` (UUID v4 only), `reference` (170 character limit), `service` (`grants-ui` only).

### Response

`200 OK`

```json
{
  "data": {
    "uploadId": "9fcaabe5-77ec-44db-8356-3a6e8dc51b13",
    "uploadUrl": "https://cdp-uploader.test.cdp-int.defra.cloud/upload-and-scan/9fcaabe5-77ec-44db-8356-3a6e8dc51b13",
    "statusUrl": "/api/v2/sbi/899000001/submissions/550e8400-e29b-41d4-a716-446655440000/uploads/9fcaabe5-77ec-44db-8356-3a6e8dc51b13/status"
  }
}
```

### Status codes and errors

| Code | When | Example `message` |
|---|---|---|
| 200 | Upload session created. | |
| 400 | Invalid body: `submissionId` not a UUID v4, `reference` empty or over 170 characters, `service` not `grants-ui`, `redirect` does not match `^\/(?!\/)[^\s]*$`, or a required or unknown field is present incorrectly. Nothing is stored. | `submissionId must be a valid UUID v4` |
| 401 / 403 | Missing, invalid or unauthorised token. | |
| 409 | `submissionId` already exists for a **different SBI**, or the application is **already submitted**. Nothing is stored. | `submissionId cannot be used for this request` |
| 502 / 504 | CDP Uploader failed or timed out, as v1. | |
| 503 | The upload session could not be saved, as v1. | |

Both 409 cases return the same `message` and no machine-readable code, so a client cannot tell whether an ID belongs to another SBI or the application is submitted. The message never reveals the other SBI. Decision of 2026-12-08.

### Repeated requests

- A repeat with the same `submissionId` and SBI, for an application that is not submitted, is normal: it is another upload of the same application. It returns `200` with a new `uploadId`. SFD does not deduplicate; an accidental double send creates two upload sessions. **Open**: whether GrantsUI needs deduplication.
- A repeat with a different `reference` or `crn` is accepted and stored as received (see common rules). A file's own CRN does not reach CRM.
- An upload session is single use. A repeat never returns an earlier session.
- GrantsUI can [cancel an unused session](cancellation.md) left by a repeated initiate. If the initiate response times out before GrantsUI receives the ID, [submission returns the missing ID](submission.md#6-recovery-after-an-initiate-timeout) in `incompleteUploadIds` on `409 UPLOADS_INCOMPLETE`. To upload again after cancellation, initiate a new session.
- A `submissionId` that is already submitted is rejected with `409`.

### Examples

Valid:

```
POST /api/v2/uploader/initiate
{
  "submissionId": "550e8400-e29b-41d4-a716-446655440000",
  "sbi": 899000001,
  "crn": 9990000001,
  "frn": 9990000002,
  "reference": "GRANT-2026-0001",
  "service": "grants-ui",
  "uosr": "800000001_submission-123",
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
{ "submissionId": "550e8400-e29b-41d4-a716-446655440000", "sbi": 899000002, ... }
→ 409 { "statusCode": 409, "error": "Conflict", "message": "submissionId cannot be used for this request" }
```

Already submitted:

```
→ 409 { "statusCode": 409, "error": "Conflict", "message": "submissionId cannot be used for this request" }
```

`service` other than `grants-ui`:

```
{ "service": "fcp-sfd-frontend", ... }
→ 400 { "statusCode": 400, "error": "Bad Request", "message": "service must be grants-ui", ... }
```

## Status

`GET /api/v2/sbi/{sbi}/submissions/{submissionId}/uploads/{uploadId}/status`

The SBI and the `submissionId` are in the path, as in submission and removal. The request has no body. GrantsUI calls the `statusUrl` that initiate returns and does not build the path itself. **Open:** proposed by SFD on 2026-12-16, until GrantsUI agrees through FLS1-261.

| Parameter | Type | Rule |
|---|---|---|
| `sbi` | integer | The SBI of the application, in the v1 `sbi` range: `SBI_MIN` to `SBI_MAX` inclusive (`src/constants/schemas.js`). |
| `submissionId` | string | UUID v4. The application's `submissionId`. |
| `uploadId` | string | UUID v4. The `uploadId` that initiate returned. |

A value that breaks these rules returns `400`. A path with no SBI does not match the route and returns `404`.

For active sessions, the proxying to CDP Uploader, the `form` and `metadata` fields, and the removal of the internal journey id are as v1, except that `form` leaves out deleted files ([Removed files](#removed-files)).

**Open:** the removal status rules below are an SFD proposal of 2026-12-16, awaiting GrantsUI agreement through FLS1-261. They add `removal-pending` and `removed`, leave deleted files out of `form`, and exclude deleted files when deciding the upload's stage.

### Matching the upload to the application

SFD reads the session it saved at initiate for the `uploadId` and compares its SBI and `submissionId` with the path. If either differs, or SFD holds no session for the `uploadId`, SFD returns `404` and does not call CDP Uploader. The `404` is the same as for an `uploadId` that CDP Uploader does not know, so it does not reveal another business's upload. The path values are a check against the saved values, not a second source of them. The check stops a wrong `uploadId` from showing another business's file names and CRN. It gives no protection against the caller, which SFD trusts.

After matching scope, SFD answers a cancelled session from its saved record without calling CDP Uploader. Return `200` with `uploadStatus` and `stage` both `cancelled`, `errors: null`, `form: {}` and the usual mapped `metadata` from initiate. This remains true after submission or a late callback.

A refused status read shows no data and changes nothing, so it sends no audit event. SFD logs one warning with `event.type` `upload_status_scope_mismatch`, the path SBI, the `submissionId` and the `uploadId`, and no CRN. It also increments a metric that an alert can watch. An unknown `uploadId` that CDP Uploader does not know is not a mismatch and is not counted. Decision of 2026-12-17. The read route makes the same check and logs `file_read_scope_mismatch` ([blob.md](blob.md#audit-and-logging)).

### Response

`200 OK` with `{ "data": { "uploadStatus", "stage", "errors", "form", "metadata" } }`.

| `uploadStatus` | `stage` | Meaning |
|---|---|---|
| `pending` | `scanning` | CDP Uploader is still uploading or scanning. As v1. |
| `pending` | `awaiting-callback` | Scan finished; SFD has not yet saved the callback. As v1. |
| `failure` | `rejected-by-scanner` | At least one file was rejected (for example a virus or wrong type). `errors` lists each file. As v1. |
| `failure` | `rejected-by-processor` | The callback failed validation in SFD. As v1. |
| **`held`** | **`held`** | **New.** Every file is scanned clean and SFD has saved the callback with no failure. At least one file remains held and none is removal pending. The remaining files are waiting for submission. Other uploads of the application may prevent submission. |
| `pending` | **`removal-pending`** | **Proposed, open.** SFD has marked at least one file of the upload for removal and has not confirmed the deletion. The file stays in `form`. Submission returns `409` `REMOVAL_IN_PROGRESS` ([submission.md](submission.md#file-removal-during-submission)). |
| `cancelled` | `cancelled` | GrantsUI [cancelled the session](cancellation.md). It has no files to release and no longer blocks submission. |
| **`removed`** | **`removed`** | **Proposed, open.** SFD has confirmed deletion of every file of the upload ([removal.md](removal.md)). `form` lists no file. Nothing from this upload is released. |
| `success` | **`accepted`** | After submission. SFD holds the delivery message for every remaining file and has not yet published all of them. Deleted files are excluded. |
| `success` | **`published`** | After submission. SFD has published the document event for every remaining file. Deleted files are excluded. |
| `failure` | `delivery-failed` | After submission. Publishing at least one file failed permanently. |

v2 does not return `success` / `accepted` before submission. Nothing is published before submission, so `accepted`, `published` and `delivery-failed` appear only after it.

### Stages after submission

A file moves `held` → `accepted` → `published`, or `held` → `accepted` → `delivery-failed`. `published` and `delivery-failed` are final: SFD does not retry once a failure is permanent, and a published file is never reported as failed. A submitted file is never reported `held` again.

`published` is read from the file's `messaging.publishedAt`, which SFD sets when SNS accepts the document event. It does **not** confirm that CRM received the event or created a case; SFD cannot see what CRM does after publication. GrantsUI must not treat `published` as "case created".

`delivery-failed` means the file's delivery failed permanently and `messaging.publishedAt` is not set. `errors` is `[{ "field": "delivery", "errorType": "permanent-failure" }]`. `errors` is `null` for `accepted` and `published`.

For sessions other than `cancelled`, one upload can hold several files and reports one stage. Deleted files take no part in this rule. An upload whose every file is deleted reports `removed` ([Removed files](#removed-files)). Otherwise the worst remaining file decides:

1. `delivery-failed` if any file failed permanently and is not published.
2. Otherwise `accepted` if any file is not yet published.
3. Otherwise `published`.

So `errors` carries the single `delivery` entry however many files failed, and `published` appears only when every remaining file is published. An upload with one published file and one deleted file reports `published`.

### When `held` appears

`held` appears when all of these are true: CDP Uploader reports `ready`, there are no rejected files, SFD has saved the callback and no failure is recorded, the application has not been submitted, at least one file remains held, and no file of the upload is removal pending. Nothing is sent to CRM until submission.

`errors` is `null` for `held`.

### Removed files

**Proposed, open:** SFD proposal of 2026-12-16, awaiting GrantsUI agreement through FLS1-261.

CDP Uploader is not told of a removal and reports the file in `form`. SFD reads each file's saved removal state.

- A deleted file is left out of `form`. The structure and values of the remaining entries do not change.
- A removal pending file stays in `form` until SFD confirms the deletion.

Before submission, for an upload with at least one file whose callback is saved with no failure and no rejected files, the stage is decided in this order:

1. `removal-pending` if any file is removal pending.
2. Otherwise `held` if any file remains held.
3. Otherwise `removed`, because every file is deleted.

An upload session that has received no files is not `removed`.

After submission, deleted files take no part in the worst file rule in [Stages after submission](#stages-after-submission). An upload whose every file is deleted reports `removed`, even if other uploads of the application are submitted. A file cannot be removal pending after submission, because submission does not commit while any file of the application is removal pending ([submission.md](submission.md#shared-file-state)).

`errors` is `null` for `removal-pending` and `removed`. Status returns `200` for both; `404` means an unknown upload, not a deleted file.

These rules cover every removal. Only a file whose callback is saved with no failure can be removed. Removal during scanning or while awaiting the callback returns `404` and changes nothing ([removal.md](removal.md#which-files-can-be-removed)). Decided by SFD on 2026-12-16 (V2 Questions, "GrantsUI status read before removal").

An upload that reports `removed` counts as complete for submission and does not block it ([submission.md](submission.md#what-must-be-complete)).

### File ID before the file is held

Each `form` entry carries `fileId` in every stage, as v1. A file can be removed only once it is held; before then removal returns `404` ([removal.md](removal.md#which-files-can-be-removed)). No file is removed during its scan, so the upload's first callback is always saved before any removal. A later callback for a removed file can only be a duplicate, and SFD keeps the file deleted ([removal.md](removal.md#the-deleted-file-record)).

### Status codes and errors

| Code | When |
|---|---|
| 200 | Status returned. |
| 400 | `sbi`, `submissionId` or `uploadId` is invalid. |
| 401 / 403 | Token problem. |
| 404 | SFD has no upload for this `uploadId` under the path SBI and `submissionId`. The response is the same for an unknown `uploadId` and for an upload under another application or SBI. The `message` is `uploadId was not found`. |
| 502 / 504 | CDP Uploader failed or timed out. |
| 503 | SFD could not read the saved upload session. SFD does not call CDP Uploader. The `message` is `Status could not be read`. Retry the request. Answered as initiate, submission, removal and reading a file answer a failed database operation. Decision of 2026-12-17 by the SFD lead developer. |

### Examples

Scanning:

```
GET /api/v2/sbi/899000001/submissions/550e8400-e29b-41d4-a716-446655440000/uploads/9fcaabe5-77ec-44db-8356-3a6e8dc51b13/status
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

Removal pending (file remains in `form` until deletion is confirmed):

```
→ 200 { "data": { "uploadStatus": "pending", "stage": "removal-pending", "errors": null, ... } }
```

Removed (every file of the upload deleted; `form` lists no file):

```
→ 200 { "data": { "uploadStatus": "removed", "stage": "removed", "errors": null, ... } }
```

If only one of two files in an upload is deleted, `form` lists only the remaining file. Before submission, that upload reports `held` once no removal is pending.

Accepted (submitted, not yet published):

```
→ 200 { "data": { "uploadStatus": "success", "stage": "accepted", "errors": null, ... } }
```

Published (every remaining file published; not a confirmation that CRM created a case):

```
→ 200 { "data": { "uploadStatus": "success", "stage": "published", "errors": null, ... } }
```

Delivery failed (one file of several failed permanently):

```
→ 200 { "data": { "uploadStatus": "failure", "stage": "delivery-failed",
        "errors": [ { "field": "delivery", "errorType": "permanent-failure" } ], ... } }
```

Another application or SBI:

```
GET /api/v2/sbi/899000002/submissions/550e8400-e29b-41d4-a716-446655440000/uploads/9fcaabe5-77ec-44db-8356-3a6e8dc51b13/status
→ 404 { "statusCode": 404, "error": "Not Found", "message": "uploadId was not found" }
```

## Open items

| Item | Owner | Decision |
|---|---|---|
| `type` required, and the document types | GrantsUI | open |
| Deduplication of a double initiate | GrantsUI | open |
| Removal status: `pending` / `removal-pending`, `removed` / `removed`, and deleted files excluded from `form` and stage calculation | GrantsUI (FLS1-261) | open (SFD proposal of 2026-12-16) |
| SBI and submissionId in the status path | GrantsUI (FLS1-261) | open (SFD proposal of 2026-12-16) |
