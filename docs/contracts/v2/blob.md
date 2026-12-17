# v2 contract: read a file

**Status: DRAFT.** Anything not agreed is marked **open**. Open questions for GrantsUI and CRM support are raised only through [FLS1-261](https://eaflood.atlassian.net/browse/FLS1-261) and recorded in its decision list ([V2 Questions](https://eaflood.atlassian.net/wiki/spaces/SFD/pages/6653053889/V2+Questions), Confluence, SFD space). <!-- sfd-id-check: allow - Confluence page ID, not a CRN -->

Part of the [FLS1-255](https://eaflood.atlassian.net/browse/FLS1-255) contract work. The ticket for this part is [FLS1-262](https://eaflood.atlassian.net/browse/FLS1-262). This document defines the contract only. No v2 endpoint is built here. v1 does not change, except for the blob route exception in [CRM and the v1 blob route](#crm-and-the-v1-blob-route).

Related contracts:

- [initiate-status.md](initiate-status.md): v2 initiate and status (FLS1-257).
- [submission.md](submission.md): submission (FLS1-258).
- [removal.md](removal.md): removal of a document before submission (FLS1-259).
- [crm-event.md](crm-event.md): the CRM document event sent for each released file (FLS1-260).

All values in the examples are made up.

## Why v2 needs its own read route

The v2 routes accept GrantsUI's Cognito client ID only, and GrantsUI's client ID is refused on every v1 route (decision of 2026-12-16 by the SFD lead developer). GrantsUI therefore cannot use `GET /api/v1/blob/{fileId}`. This route gives GrantsUI a time-limited link to a file of its own application.

The v1 route cannot serve GrantsUI safely. v1 finds the file by `fileId` alone (`src/repos/metadata.js:10-22`), so a wrong `fileId` returns another business's file. v2 checks the SBI and `submissionId` in the path, as status, submission and removal do.

v1 does not change, except for the removal exception in [CRM and the v1 blob route](#crm-and-the-v1-blob-route). Decision of 2026-12-16 by the SFD lead developer.

## Common rules

- **Authentication.** Bearer JWT, as v1. GrantsUI uses its own Cognito client ID. The v2 routes accept GrantsUI's client ID only, and any other caller receives `403`. GrantsUI's client ID is refused on every v1 route. Decision of 2026-12-16 by the SFD lead developer.
- **Enforcement.** SFD accepts a Cognito token when its `client_id` is in `AUTH_COGNITO_CLIENT_IDS` (`src/plugins/auth/cognito-options.js:26-30`, `src/config/auth.js:35-41`), and gives every accepted token the same scope (`src/plugins/auth/create-auth-strategy.js:107-109`). Refusing GrantsUI on v1, and other callers on v2, needs a change to the auth plugin. That change belongs to the work that builds the v2 endpoints.
- **Errors.** Error bodies use the v1 shape: `{ "statusCode", "error", "message" }` (`src/api/v1/schemas/responses.js`). Validation errors also carry `validation` (`source`, `keys`). No message contains a CRN or SBI.
- **Scope.** SFD serves a file only under the SBI and `submissionId` saved at initiate for the upload that holds it. The path values are a check against the saved values, not a second source of them.
- **Logs.** As [removal.md](removal.md#common-rules) and [submission.md](submission.md#common-rules): logs may hold the SBI, `submissionId` and file IDs. A CRN in a log is masked. A full CRN is never logged. File names are not logged. The presigned URL is not logged, because anyone who holds it can read the file until it expires.

## Read a file

**Proposed: `GET /api/v2/sbi/{sbi}/submissions/{submissionId}/files/{fileId}/blob`.** **Open:** proposed by SFD on 2026-12-16, until GrantsUI agrees through FLS1-261.

The path extends the removal path, `DELETE /api/v2/sbi/{sbi}/submissions/{submissionId}/files/{fileId}` ([removal.md](removal.md)), so that one file has one address. The `/blob` segment names what is returned: a link to the file's content, not the file record. The alternative, `GET .../files/{fileId}`, would give the same address to removal and to reading, but would leave no address for a file record if one is needed later. **Open:** the name of the final segment.

### Request

The request has no body.

| Path parameter | Type | Required | Rule |
|---|---|---|---|
| `sbi` | integer | yes | The SBI of the application, in the v1 `sbi` range: `SBI_MIN` to `SBI_MAX` inclusive (`src/constants/schemas.js`). |
| `submissionId` | string | yes | UUID v4 identifying the application. |
| `fileId` | string | yes | UUID v4 identifying the file, as v1 (`src/api/v1/blobs/schemas/params.js`). |

```http
GET /api/v2/sbi/899000001/submissions/550e8400-e29b-41d4-a716-446655440000/files/123e4567-e89b-42d3-a456-426655440002/blob
Authorization: Bearer {accessToken}
```

A value that breaks these rules returns `400`. A path with no SBI does not match the route and returns `404`.

### Which files can be read

SFD saves a file record, with its S3 reference, only when CDP Uploader's clean callback arrives. v1 finds that record by `fileId` alone (`src/repos/metadata.js:10-22`). v2 also compares the record's SBI and `submissionId` with the path. The stages are those in [initiate-status.md](initiate-status.md#status). A stage belongs to the upload, but SFD decides the outcome from the state of the file named in the request, as removal does ([removal.md](removal.md#which-files-can-be-removed)). For example, an upload with one removal-pending file and one held file reports `removal-pending`: the held file can be read and the removal-pending file cannot. The outcome for a file in each stage is:

| Stage of the file | What SFD holds | Read |
|---|---|---|
| `scanning`, `awaiting-callback` | No file record. Status shows the `fileId` in `form` at these stages, as v1 ([initiate-status.md](initiate-status.md#file-id-before-the-file-is-held)), but SFD holds nothing to serve. | `404`. |
| `rejected-by-scanner`, `rejected-by-processor` | A status record only. No file record and no S3 reference. | `404`. A rejected file is never served. |
| `held` | A file record and the object in S3. | `200` with a link. |
| `removal-pending` | A file record marked removal-pending ([removal.md](removal.md#failed-delete-and-retry)). The file stays in the status `form` until SFD confirms the deletion ([initiate-status.md](initiate-status.md#removed-files)). | `404`. SFD issues no new link from the moment the file is marked removal-pending. |
| `removed` | A deleted file record ([removal.md](removal.md#the-deleted-file-record)). | `404`. |
| `accepted`, `published`, `delivery-failed` | A released file record and the object in S3. | `200` with a link. |

### Response

`200 OK`, as v1 (`src/api/v1/blobs/schemas/responses.js`):

```json
{
  "data": {
    "url": "https://example.test/{bucket}/{key}?X-Amz-Expires=300&X-Amz-Signature=example"
  }
}
```

`url` is an S3 presigned URL for the file's object, made as v1 makes it (`src/repos/s3.js:9-23`). It expires after `S3_PRESIGNED_URL_EXPIRY_SECONDS`, 300 seconds by default (`src/config/aws.js:42-46`). Signing does not contact S3 and does not check that the object exists. SFD decides from its own file record whether a link may be issued.

A link already given out works until it expires or the object is deleted ([removal.md](removal.md#download-links)).

### Status codes and errors

| Code | When | Caller action | Example `message` |
|---|---|---|---|
| 200 | The file is held or released, and belongs to the SBI and `submissionId` in the path. | Use the link before it expires. Request a new one after expiry. | (no error) |
| 400 | `sbi`, `submissionId` or `fileId` is invalid. | Correct the request. | `fileId must be a valid UUID v4` |
| 401 / 403 | Missing, invalid or unauthorised token. `403` also answers any caller other than GrantsUI. SFD never uses it to show that a file exists. | Correct the token. | |
| 404 | SFD has no file it may serve for this `fileId` under the path SBI and `submissionId`. The response is the same for an unknown file, a file under another application or SBI, a file whose clean callback is not saved, a rejected file, and a file that is removal-pending or removed. | Do not offer the file to the farmer. | `fileId was not found` |
| 503 | SFD could not read the file record or could not make the link. v1 answers these with `500` (`src/api/v1/blobs/index.js:56-61`); v2 answers `503`, as removal and submission do. | Request the link again. | `The file link could not be issued` |

A failure of the database or S3 returns `503`, the same code as removal ([removal.md](removal.md#status-codes-and-errors)) and submission ([submission.md](submission.md#status-codes-and-errors)). Decision of 2026-12-16 by the SFD lead developer.

### Order of checks

SFD makes the checks in this order and returns the response for the first that applies:

1. authentication (`401` / `403`);
2. request validation (`400`);
3. no file record for the `fileId` under the path SBI and `submissionId` (`404`);
4. the file is removal-pending or removed (`404`, the same response);
5. make the link (`200`, or `503` on failure).

### Repeated requests

Each request returns a new link and sends a new audit event, as v1. A read changes nothing.

## Audit and logging

A successful read produces one audit event, as v1 (`src/api/v1/blobs/index.js:43-53`):

- `entities`: one entry with `entity` `document`, `action` `read` and `entityid` the file ID;
- `accounts`: the SBI and the CRN, built as v1 builds them (`src/utils/build-audit-accounts.js`). The CRN is the uploader's CRN from the file record, not the reader's ([audit-events.md](../../audit-events.md#accounts));
- `status`: `success`.

A failure to publish the audit event is logged and does not change the response, as v1.

A refused read (`404`) shows no data and changes nothing, so it sends no audit event, as v1. When the file exists under another SBI or `submissionId`, SFD logs one warning with `event.type` `file_read_scope_mismatch`, the path SBI, the `submissionId` and the `fileId`, and no CRN. It also increments a metric that an alert can watch, as status does for its scope check ([initiate-status.md](initiate-status.md#matching-the-upload-to-the-application)). A `fileId` that SFD holds no file record for is not a mismatch and is not counted. Decision of 2026-12-17.

An auth failure (`401` or `403`) produces the auth failure audit event. On the v1 blob route that event names the document, because the file ID is in the path (`src/plugins/auth/index.js:42`, [audit-events.md](../../audit-events.md#entityid-convention)). **Proposed:** the v2 read route does the same. **Open.**

## CRM and the v1 blob route

**Assumption** (SFD, 2026-12-16): CRM keeps fetching files through `GET /api/v1/blob/{fileId}`. The `url` in the v2 CRM document event therefore stays on the v1 route ([crm-event.md](crm-event.md#example-events)). The v1 blob exception remains: for a removal-pending or removed v2 file, the v1 route returns `404` and issues no link (V2 Questions, "Blob link for a removed file", 2026-12-15).

**Open:** whether CRM should move to the v2 read route. That would conflict with the decision of 2026-12-16 that the v2 routes accept GrantsUI's client ID only.

## Worked examples

All examples use the application `550e8400-e29b-41d4-a716-446655440000`, tied at initiate to SBI `899000001`. The file `123e4567-e89b-42d3-a456-426655440002` (`field-map.png`) is `held` unless stated. The file `123e4567-e89b-42d3-a456-426655440003` belongs to the same application and is in an upload that is `scanning` or rejected.

### 1. Read a held file

```
GET /api/v2/sbi/899000001/submissions/550e8400-e29b-41d4-a716-446655440000/files/123e4567-e89b-42d3-a456-426655440002/blob
→ 200 { "data": { "url": "https://example.test/{bucket}/{key}?X-Amz-Expires=300&X-Amz-Signature=example" } }
```

SFD sends one `read` audit event with the SBI and the uploader's CRN.

### 2. Another application or SBI

```
GET /api/v2/sbi/899000002/submissions/550e8400-e29b-41d4-a716-446655440000/files/123e4567-e89b-42d3-a456-426655440002/blob
→ 404 { "statusCode": 404, "error": "Not Found", "message": "fileId was not found" }
```

The response is the same as for a file that does not exist. SFD logs a `file_read_scope_mismatch` warning with no CRN and increments the metric.

### 3. A removal-pending or removed file

The farmer has asked to remove the file, and the removal is pending or complete.

```
GET /api/v2/sbi/899000001/submissions/550e8400-e29b-41d4-a716-446655440000/files/123e4567-e89b-42d3-a456-426655440002/blob
→ 404 { "statusCode": 404, "error": "Not Found", "message": "fileId was not found" }
```

### 4. A file being scanned, or rejected

```
GET /api/v2/sbi/899000001/submissions/550e8400-e29b-41d4-a716-446655440000/files/123e4567-e89b-42d3-a456-426655440003/blob
→ 404 { "statusCode": 404, "error": "Not Found", "message": "fileId was not found" }
```

### 5. After submission

The file was released and is `accepted`.

```
GET /api/v2/sbi/899000001/submissions/550e8400-e29b-41d4-a716-446655440000/files/123e4567-e89b-42d3-a456-426655440002/blob
→ 200 { "data": { "url": "https://example.test/{bucket}/{key}?X-Amz-Expires=300&X-Amz-Signature=example" } }
```

### 6. GrantsUI on the v1 route

```
GET /api/v1/blob/123e4567-e89b-42d3-a456-426655440002
→ 403
```

GrantsUI's client ID is refused on every v1 route.

## Open items

| Item | Owner | Decision |
|---|---|---|
| The path `GET /api/v2/sbi/{sbi}/submissions/{submissionId}/files/{fileId}/blob`, and the name of its final segment | GrantsUI (FLS1-261) | open (SFD proposal of 2026-12-16) |
| Failure code | SFD | `503`, as removal and submission. Decision of 2026-12-16 by the SFD lead developer. |
| `event.type` and metric for a refused read under another SBI or `submissionId` | SFD | `file_read_scope_mismatch`, and a metric that an alert can watch, as status. Decision of 2026-12-17. |
| Auth failure audit names the document on the v2 read route, as on the v1 blob route | SFD | open (proposed) |
| Whether GrantsUI reads files after submission | SFD | Yes. A released file can be read after submission. Decision of 2026-12-16 by the SFD lead developer. |
| Whether CRM moves to the v2 read route | SFD and CRM support | open. Assumed not: CRM keeps the v1 route. |
