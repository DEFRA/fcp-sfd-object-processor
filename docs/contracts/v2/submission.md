# v2 contract: submit an application

**Status: DRAFT.** Anything not agreed is marked **open**. Open questions for GrantsUI and CRM support are raised only through [FLS1-261](https://eaflood.atlassian.net/browse/FLS1-261) and recorded in its decision list (V2 Questions, Confluence, SFD space).

Part of the [FLS1-255](https://eaflood.atlassian.net/browse/FLS1-255) contract work ([FLS1-258](https://eaflood.atlassian.net/browse/FLS1-258)). This document defines the contract only. No v2 endpoint is built here. v1 does not change. Reopening and resubmission are out of scope for this release (decision of 2026-12-02).

Related contracts:

- [initiate-status.md](initiate-status.md): v2 initiate and status (FLS1-257).
- [removal.md](removal.md): removal of a document before submission (FLS1-259).
- [crm-event.md](crm-event.md): the CRM document event sent for each released file (FLS1-260).
- [blob.md](blob.md): reading a file through a time-limited link (FLS1-262).

All values in the examples are made up. CRNs are test values. No example contains a real CRN or SBI.

## Common rules

- **One SBI per application.** Initiate ties each `submissionId` to one SBI and rejects the same `submissionId` with another SBI ([initiate-status.md](initiate-status.md), `409`). Submission uses that saved SBI. If any file saved under the `submissionId` carries another SBI, SFD rejects the whole submission with `409` (standard message, no `code`) and releases nothing. The SBI check is not a filter. SFD does not release only the files that match.
- **SBI in the path.** The submission request carries the SBI in its path, as removal does ([removal.md](removal.md)). SFD compares it with the SBI saved at initiate. If no application exists for the `submissionId` under the path SBI, SFD returns `404` and releases nothing. The `404` is the same whether the application is missing or belongs to another SBI, as in [removal.md](removal.md), so it does not reveal another business's application. The path SBI is a check against the saved SBI, not a second source of it. It stops a wrong `submissionId` from releasing another business's files under the submitter's CRN. It gives no protection against the caller, which SFD trusts. **Open:** proposed by SFD on 2026-12-15, until GrantsUI agrees through FLS1-261.
- **Trust in the caller.** SFD authenticates the calling system, not the person. It trusts GrantsUI to send the CRN of the signed in user who submits and does not check that the CRN belongs to that person or business.
- **The submitter's CRN.** The request CRN is the application's CRN. SFD sends it on every file released. SFD never takes it from an upload's CRN. CRM support confirm the submitter's CRN as the case contact, with the SBI as the organisation (decision of 2026-12-10).
- **One decision at a time per application.** SFD decides submission, initiate, cancellation and removal for one application one at a time. An upload session saved before submission commits takes part in the completeness check unless cancelled. An initiate that arrives while submission is in progress, or after it commits, receives `409` ([initiate-status.md](initiate-status.md)). Removal follows [File removal during submission](#file-removal-during-submission). **Open:** the rule for initiate and submission, for FLS1-257 and FLS1-258.
- **Authentication.** Bearer JWT, as v1. GrantsUI uses its own Cognito client ID. The v2 routes accept GrantsUI's client ID only, and any other caller receives `403`. GrantsUI's client ID is refused on every v1 route. Decision of 2026-12-16 by the SFD lead developer. Enforcing this needs a change to the auth plugin ([blob.md](blob.md#common-rules)).
- **Errors.** Error bodies use the v1 shape: `{ "statusCode", "error", "message" }` (`src/api/v1/schemas/responses.js:6-42`). Validation errors also carry `validation` (`source`, `keys`). The two retryable submission `409` responses also carry `code` (see [Status codes and errors](#status-codes-and-errors)). Only `UPLOADS_INCOMPLETE` also carries `incompleteUploadIds`. The SBI conflict `409` uses the response agreed for initiate: the standard message and no `code`. No message or code contains a CRN or SBI.
- **Logs.** Logs may hold the SBI, `submissionId`, `journeyId` and file IDs. They use the ECS fields set in the [Tracing section of crm-event.md](crm-event.md#tracing): `event.reference` for the `journeyId` and `transaction.id` for the `correlationId`. The SBI is in the request path, so access logs hold it. A CRN is masked. A full CRN is never logged. File names are not logged.

## Submit

**Proposed: `POST /api/v2/sbi/{sbi}/submissions`.** Method and path are **open** until agreed through FLS1-261.

### Request

The path carries the SBI. The body has exactly two fields. Unknown fields are rejected. There is no file list.

| Path parameter | Type | Required | Rule |
|---|---|---|---|
| `sbi` | integer | yes | 9 digits, as v1. Must be the SBI saved at initiate for the `submissionId`. |

| Field | Type | Required | Rule |
|---|---|---|---|
| `submissionId` | string | yes | UUID v4 identifying the application. The same value sent on every initiate. |
| `crn` | integer | yes | The signed in submitter's CRN. Same rule as v1 `crn`: an integer between `CRN_MIN` and `CRN_MAX` (`src/constants/schemas.js`). |

```http
POST /api/v2/sbi/899000001/submissions
Authorization: Bearer {accessToken}
Content-Type: application/json

{
  "submissionId": "550e8400-e29b-41d4-a716-446655440000",
  "crn": 9990000001
}
```

### What must be complete

GrantsUI must not submit until every non-cancelled upload for the application is complete (recorded as agreed with GrantsUI on 2026-12-08 in the delivery scope).

SFD checks this from its own saved status records. It makes no call to CDP Uploader at submission. An upload is complete when SFD has saved a status record for its callback. In the v2 status contract such an upload reports `held`, `rejected-by-scanner`, `rejected-by-processor`, `removal-pending` or `removed`. An upload that reports `removed` has nothing to release and does not block submission. An upload that reports `removal-pending` is complete, but submission refuses it with `409` `REMOVAL_IN_PROGRESS` before checking completeness (see [File removal during submission](#file-removal-during-submission)). If any non-cancelled upload of the application is not complete, SFD rejects the submission with `409` and releases nothing.

SFD saves a status record for every callback it processes, keyed by the upload's `journeyId` as `correlationId` (`src/mappers/status.js:60-68`, `src/mappers/status.js:80-90`):

- a clean callback, in the same transaction as its metadata and outbox entries (`src/services/metadata-service.js:20-28`);
- a callback that fails schema validation (`src/api/v1/callback/index.js:66-67`);
- a callback that fails contract or semantic validation, including one with a file rejected by the scanner, which fails stage 2 (`src/api/v1/callback/validation/validate-callback-payload.js:64-69`, `src/api/v1/callback/validation/handle-validation-failure.js:23-24`).

Two cases leave an upload with no record that SFD can join to its session, so the upload stays not complete:

- saving a failure record fails. SFD logs the error and answers the callback with `201` (`src/api/v1/callback/validation/handle-validation-failure.js:23-27`, `src/api/v1/callback/index.js:66-70`);
- the callback's `journeyId` cannot be resolved. SFD keys the record by a generated ID (`src/services/journey-correlation-service.js:64-68`).

An unused session blocks submission with `409 UPLOADS_INCOMPLETE` until GrantsUI [cancels it](cancellation.md). If cancellation commits first, submission excludes that session from completeness checks and the release list. If submission checks first, the unused session still blocks it. Retry after cancellation succeeds.

Only a file whose callback is saved with no failure can be removed, so removal never affects whether an upload is complete ([removal.md](removal.md#which-files-can-be-removed)). Decided by SFD on 2026-12-16 (V2 Questions, "GrantsUI status read before removal").

SFD also rejects the submission with `409` while any file of the application is being removed (see [File removal during submission](#file-removal-during-submission)).

### Which files are released

On the first successful submission SFD releases every `held` file of the application and its SBI, once. A `held` file is scanned clean and its callback is saved with no failure ([initiate-status.md](initiate-status.md)).

SFD does not release:

- a file rejected by the scanner or by SFD's callback validation;
- a file whose removal SFD has confirmed ([removal.md](removal.md)).

In one atomic database operation SFD records the application as submitted with the submitter's CRN and the list of released files, and creates one outbox entry per released file. The released list is fixed by that operation and never grows.

Each released file produces one CRM document event, as defined in [crm-event.md](crm-event.md):

- `correlationId` is the application's `submissionId`, the same on every file;
- `filesInBatch` is the number of files released;
- `crn` is the submitter's CRN from this request.

Delivery to SNS and CRM happens after the response. Each released file moves from `held` to `accepted`, then `published` or `delivery-failed` ([initiate-status.md](initiate-status.md)).

### Audit

SFD sends one audit event per released file, after the submission is recorded:

- `entities`: one entry with `entity` `document`, `action` `released` and `entityid` the file ID;
- `accounts`: the SBI and the submitter's CRN, built as v1 builds them (`src/utils/build-audit-accounts.js:32-44`, used at `src/api/v1/callback/index.js:124`);
- `status`: `success`.

The audit `accounts` is the only place the full CRN appears, as in v1. A repeat submission sends no audit event. **Open:** the action name `released` and the event fields.

### Response

`200 OK`. The response lists every file released. It does not confirm that SNS or CRM has received any file. It does not contain a CRN or SBI.

```json
{
  "data": {
    "submissionId": "550e8400-e29b-41d4-a716-446655440000",
    "alreadySubmitted": false,
    "filesReleased": [
      { "fileId": "123e4567-e89b-42d3-a456-426655440001", "fileName": "evidence.pdf" },
      { "fileId": "123e4567-e89b-42d3-a456-426655440002", "fileName": "field-map.png" }
    ]
  }
}
```

| Field | Meaning |
|---|---|
| `submissionId` | The application submitted. |
| `alreadySubmitted` | `false` for the request that released the files. `true` for a repeat. |
| `filesReleased` | Every file released for the application, in the order SFD recorded them. Never empty in a `200` response. |

**Open:** the response envelope and field names.

### Status codes and errors

| Code | `code` | When | Files released | Retry | Example `message` |
|---|---|---|---|---|---|
| 200 | | First successful submission, or a repeat of it. | First request: every held file. Repeat: none. | | (no error) |
| 400 | | Invalid path SBI, or invalid JSON or body: a field missing, unknown, of the wrong type or out of range. | None | After correcting the request. | `submissionId must be a valid UUID v4` |
| 401 / 403 | | Missing, invalid or unauthorised token. | None | After correcting the token. | |
| 404 | | SFD has no upload for this `submissionId` under the path SBI. The response is the same when the `submissionId` belongs to another SBI. | None | No. | `submissionId was not found` |
| 409 | | Files saved under the `submissionId` do not all carry the saved SBI. Initiate prevents this, so it indicates inconsistent data. SFD logs the `submissionId`, SBIs and file IDs. | None | No. | `submissionId cannot be used for this request` |
| 409 | `REMOVAL_IN_PROGRESS` | A file of the application is being removed. | None | Yes, once the removal returns `200` (see [File removal during submission](#file-removal-during-submission)). | `A document is being removed` |
| 409 | `UPLOADS_INCOMPLETE` | At least one upload is incomplete. See [incomplete upload IDs](#incomplete-upload-ids). | None | Yes, once every non-cancelled upload is complete. | `All uploads must be complete before submission` |
| 422 | | The application has no file to release: all sessions were cancelled, rejected or had all files removed. | None | No. | `No documents are available for submission` |
| 503 | | SFD could not confirm the database operation. No partial release is recorded. | None | Yes. | `Submission could not be completed` |

`code` sits beside the v1 fields in the error body. The SBI conflict `409` carries no `code`, as agreed for initiate on 2026-12-08, because the caller cannot put it right by retrying.

SFD makes the checks in this order and returns the response for the first that applies:

1. authentication (`401` / `403`);
2. request validation (`400`);
3. no upload for the `submissionId` under the path SBI (`404`, the same response when it belongs to another SBI);
4. a file under the `submissionId` with another SBI (`409`, no `code`);
5. already submitted (`200`, repeat response);
6. a file being removed (`409`, `REMOVAL_IN_PROGRESS`);
7. a non-cancelled upload not complete (`409`, `UPLOADS_INCOMPLETE`);
8. no file to release (`422`).

After any error response the application is not submitted. If a `503` hid a submission that did commit, the retry receives the repeat response.

**Open:** the exact status codes, messages, `code` values and order of checks, and whether `404` and `422` use one code.

### Incomplete upload IDs

For `409 UPLOADS_INCOMPLETE`, SFD returns `incompleteUploadIds` alongside `code`. This required, non-empty array lists each incomplete, non-cancelled `uploadId` once (UUID v4). SFD uses its saved records for the matched SBI and `submissionId` at the time of the check. No other response includes the field, including `REMOVAL_IN_PROGRESS` and scope errors.

The list can include uploads in progress or awaiting callbacks. GrantsUI waits for those uploads and only requests cancellation for sessions it knows are unused. SFD checks [cancellation eligibility](cancellation.md#order-of-checks) again because a session can change after this response.

## Repeated submission

A successful submission is final for its `submissionId`. A repeat returns the data recorded by the first successful submission. It never creates an outbox entry, publishes a CRM event, sends an audit event or changes the submitter's CRN.

- A repeat returns `200` with `alreadySubmitted: true` and the same `filesReleased` list as the first response. A retry after a lost response therefore receives the same answer as the first request.
- A repeat with a different CRN changes nothing. The CRN recorded by the first successful request is the one on every released file.
- If two requests arrive together, one records the submission. The other receives the repeat response.
- After submission, initiate rejects a new upload for the `submissionId` with `409` ([initiate-status.md](initiate-status.md)), and removal refuses its files with `409` ([removal.md](removal.md)).

A request that failed (any non-`200` response) does not count as a submission. The next request is treated as the first.

## Application with no documents

An application with no documents is never submitted. GrantsUI does not submit one, and SFD sends no CRM event for it. This is a GrantsUI responsibility in the delivery scope, story 1. [crm-event.md](crm-event.md) refers to this rule. CRM rejects a `filesInBatch` of zero.

If GrantsUI sends such a request, SFD records no submission, creates no outbox entry and sends no CRM event:

- `404` if SFD has no upload for the `submissionId` (starting an application calls nothing in SFD);
- `422` if SFD has uploads but none holds a file to release.

**Open:** until GrantsUI confirms this responsibility in the FLS1-261 decision list.

## Scan result arriving after submission

Submission requires every non-cancelled upload to be complete. A cancelled session stays cancelled after submission.

If a callback arrives after submission:

- **Repeated callback for a saved file.** SFD ignores it, as v1 does. It changes nothing.
- **Callback for a cancelled session.** Acknowledge it and arrange cleanup of any delivered objects as described in [cancellation.md](cancellation.md#concurrent-requests-and-late-callbacks). No file is held or added to the released list. No CRM event is sent.

A late file is never released, because reopening is out of scope.

## File removal during submission

Removal is defined in [removal.md](removal.md): `DELETE /api/v2/sbi/{sbi}/submissions/{submissionId}/files/{fileId}`. Before deleting from S3, SFD marks the file as being removed. It confirms deletion with `200` once the deleted state is saved.

Submission and removal decide on the same file state, one at a time per application. A file is either released or deleted, never both.

### Shared file state

Submission and removal read and change one state per file. SFD applies these rules:

- Submission and removal decisions on the same application are made one at a time (see [Common rules](#common-rules)).
- Before calling S3, removal durably marks the file removal pending (removal.md, Failed delete and retry, item 1). Submission cannot commit while any file of the application is removal pending.
- Removal cannot complete after submission has committed. It returns `409` and the file is not deleted.
- The caller does not resolve an ambiguous S3 delete. SFD's background reconciliation retries it, with bounded retries and backoff, and raises a support alert when they run out (removal.md, Failed delete and retry, items 3, 6 and 7).

### Order of requests

| Order | Submission | Removal |
|---|---|---|
| Removal confirmed (`200`) before submission | The file is not released and not in `filesReleased`. Other held files are released. If none remain, `422`. | `200`. |
| Removal of a file whose scan is pending | No effect. The upload is not complete until its callback is saved, as for any upload: `409` `UPLOADS_INCOMPLETE`. | `404`. Nothing changes, because only a `held` file can be removed (removal.md). |
| Submission arrives while the file is being removed | `409` `REMOVAL_IN_PROGRESS`. Nothing is released. | Completes as defined in removal.md. |
| Submission commits before removal | `200`. The file is in `filesReleased` and has an outbox entry. | `409`. The file is not deleted. |

Submission stays refused with `REMOVAL_IN_PROGRESS` until one of these happens:

- **The removal returns `200`.** The file is deleted. GrantsUI removes it from the farmer's list and submits again. The other held files are released.
- **SFD restores the file to `held`.** SFD does this when S3 confirms the object was not deleted, and the removal returns `503` (removal.md). The next submission releases the file.

The restore to `held` is decided under the same one at a time rule as submission. While the S3 outcome is ambiguous, the file stays removal pending and blocks submission (removal.md, Failed delete and retry, items 3 and 6). If the bounded retries run out, SFD raises a support alert and submission stays blocked until support resolves the file.

GrantsUI needs no status call to learn the outcome. It retries the removal, within the interval and limit in removal.md, until the removal returns `200`. It does not retry the submission in a loop. A removal `503` keeps the file on the farmer's list (removal.md), so a submission made in the meantime gives an answer that matches that list:

- `409` `REMOVAL_IN_PROGRESS` while the outcome is unresolved;
- the file released, if SFD restored it to `held`.

**Open:** what GrantsUI shows the farmer while support resolves a file after the retries run out.

**Open:** agree this arbitration, the shared file state and what GrantsUI does while a removal is unresolved, with FLS1-259 and GrantsUI.

## Worked examples

All examples use the application `550e8400-e29b-41d4-a716-446655440000`, tied at initiate to SBI `899000001`. Two uploads hold one file each. Error messages and codes are proposed wording.

### 1. First submission

Uploads were made by CRNs `9990000002` and `9990000003`. The user with CRN `9990000001` submits.

```http
POST /api/v2/sbi/899000001/submissions
{ "submissionId": "550e8400-e29b-41d4-a716-446655440000", "crn": 9990000001 }
```

```json
200
{
  "data": {
    "submissionId": "550e8400-e29b-41d4-a716-446655440000",
    "alreadySubmitted": false,
    "filesReleased": [
      { "fileId": "123e4567-e89b-42d3-a456-426655440001", "fileName": "evidence.pdf" },
      { "fileId": "123e4567-e89b-42d3-a456-426655440002", "fileName": "field-map.png" }
    ]
  }
}
```

The request has no file list and no other field. SFD creates two outbox entries and sends two audit events. Both CRM events carry `crn` `9990000001`, `correlationId` `550e8400-e29b-41d4-a716-446655440000` and `filesInBatch` `2`. The uploaders' CRNs are not sent.

A request with an extra field is rejected:

```json
{ "submissionId": "550e8400-e29b-41d4-a716-446655440000", "crn": 9990000001, "files": [] }
→ 400 { "statusCode": 400, "error": "Bad Request", "message": "\"files\" is not allowed",
        "validation": { "source": "payload", "keys": ["files"] } }
```

### 2. The same request twice

The request in example 1 is sent again.

```json
200
{
  "data": {
    "submissionId": "550e8400-e29b-41d4-a716-446655440000",
    "alreadySubmitted": true,
    "filesReleased": [
      { "fileId": "123e4567-e89b-42d3-a456-426655440001", "fileName": "evidence.pdf" },
      { "fileId": "123e4567-e89b-42d3-a456-426655440002", "fileName": "field-map.png" }
    ]
  }
}
```

SFD creates no outbox entry and sends no event. The same applies if the repeat carries CRN `9990000004`: the released files keep CRN `9990000001`.

### 3. Removal during submission

GrantsUI asks to remove `field-map.png` (`123e4567-e89b-42d3-a456-426655440002`) at the same time as it submits.

Removal first:

```
DELETE /api/v2/sbi/899000001/submissions/550e8400-e29b-41d4-a716-446655440000/files/123e4567-e89b-42d3-a456-426655440002
→ 200 (removal.md)

POST /api/v2/sbi/899000001/submissions
→ 200 { "data": { "submissionId": "550e8400-e29b-41d4-a716-446655440000", "alreadySubmitted": false,
        "filesReleased": [ { "fileId": "123e4567-e89b-42d3-a456-426655440001", "fileName": "evidence.pdf" } ] } }
```

One event is sent, with `filesInBatch` `1`. The removed file is deleted and never sent.

Submission arrives while the removal is in progress:

```
POST /api/v2/sbi/899000001/submissions
→ 409 { "statusCode": 409, "error": "Conflict", "code": "REMOVAL_IN_PROGRESS",
        "message": "A document is being removed" }
```

Nothing is released. GrantsUI submits again once the removal returns `200`. If the removal returns `503`, GrantsUI retries the removal, not the submission.

Submission first:

```
POST /api/v2/sbi/899000001/submissions
→ 200 (both files in filesReleased, as example 1)

DELETE /api/v2/sbi/899000001/submissions/550e8400-e29b-41d4-a716-446655440000/files/123e4567-e89b-42d3-a456-426655440002
→ 409 (removal.md)
```

The file is sent and not deleted.

### 4. Application with no documents

GrantsUI does not call submission. SFD sends no CRM event.

If a request is sent for an application with no upload in SFD:

```json
{ "submissionId": "6ba7b810-9dad-41d1-80b4-00c04fd430c8", "crn": 9990000001 }
→ 404 { "statusCode": 404, "error": "Not Found", "message": "submissionId was not found" }
```

If every session was cancelled, rejected or had all files removed:

```json
{ "submissionId": "550e8400-e29b-41d4-a716-446655440000", "crn": 9990000001 }
→ 422 { "statusCode": 422, "error": "Unprocessable Entity", "message": "No documents are available for submission" }
```

In both cases nothing is recorded and no event is sent. The rule is **open** until GrantsUI confirms it in the decision list.

### 5. Upload not complete

One upload has no saved callback. It reports `pending` / `scanning`.

```
POST /api/v2/sbi/899000001/submissions
→ 409 { "statusCode": 409, "error": "Conflict", "code": "UPLOADS_INCOMPLETE",
        "message": "All uploads must be complete before submission",
        "incompleteUploadIds": ["550e8400-e29b-41d4-a716-446655440005"] }
```

Nothing is released and the application is not submitted. GrantsUI waits for the scan and callback before retrying submission.

### 6. Recovery after an initiate timeout

1. SFD saves session A, but the initiate response times out before GrantsUI receives its `uploadId` or upload URL.
2. GrantsUI retries initiate and receives session B. The farmer uploads a document through B and SFD holds it.
3. A has no callback. Submission returns `409` with the following body.

```json
{
  "statusCode": 409,
  "error": "Conflict",
  "code": "UPLOADS_INCOMPLETE",
  "message": "All uploads must be complete before submission",
  "incompleteUploadIds": ["9fcaabe5-77ec-44db-8356-3a6e8dc51b13"]
}
```

4. GrantsUI now has A's ID. Having confirmed that A was never used, it sends the [cancellation request](cancellation.md#request) for A using the same SBI and `submissionId`.
5. After cancellation returns `200`, GrantsUI retries submission. SFD releases only B's document. If cancellation returns `409`, GrantsUI checks the session status before deciding what to do next.

## Open items

Each item is a question for the FLS1-261 decision list.

| Question | Asked of | Draft position |
|---|---|---|
| Is `POST /api/v2/sbi/{sbi}/submissions`, with the response above, agreed? | GrantsUI | Proposed by SFD. |
| Are the error codes and messages agreed, including `404` and `422` for an application with no documents? | GrantsUI | As the table above. |
| Are the `code` values on the retryable `409` responses and the order of checks agreed? | GrantsUI | `REMOVAL_IN_PROGRESS` and `UPLOADS_INCOMPLETE`, in the order above. The SBI conflict `409` has no `code`, as for initiate. |
| Does GrantsUI confirm that it never submits an application with no documents (delivery scope, story 1)? | GrantsUI | Required. SFD sends no CRM event for such an application. |
| Does submission carry the SBI in its path, as removal does, checked against the SBI saved at initiate? | GrantsUI | Yes. Proposed by SFD on 2026-12-15. |
| Are initiate and submission on one application decided one at a time, with `409` for an initiate during or after submission? | SFD (FLS1-257) and GrantsUI | Yes. |
| Does an upload that reports `removed` count as complete? | GrantsUI (FLS1-261) | Yes. It has nothing to release and does not block submission. |
| Is one audit event per released file, with action `released` and the CRN only in `accounts`, agreed? | SFD | As [Audit](#audit). |
| What does GrantsUI show the farmer while support resolves a removal after the retries run out? | GrantsUI and SFD (FLS1-259) | Submission stays blocked with `REMOVAL_IN_PROGRESS`. |
| Is the arbitration between submission and removal agreed, including `409` while a file is being removed and what GrantsUI does while a removal is unresolved? | SFD (FLS1-259) and GrantsUI | As [File removal during submission](#file-removal-during-submission). |
