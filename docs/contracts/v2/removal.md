# v2 contract: remove a document before submission

**Status: DRAFT.** Anything not agreed is marked **open**. Open questions for GrantsUI and CRM support are raised only through [FLS1-261](https://eaflood.atlassian.net/browse/FLS1-261) and recorded in its decision list ([V2 Questions](https://eaflood.atlassian.net/wiki/spaces/SFD/pages/6653053889/V2+Questions), Confluence, SFD space). <!-- sfd-id-check: allow - Confluence page ID, not a CRN -->

Part of the [FLS1-255](https://eaflood.atlassian.net/browse/FLS1-255) contract work ([FLS1-259](https://eaflood.atlassian.net/browse/FLS1-259)). This document defines the contract only. No v2 endpoint is built here ([FLS1-246](https://eaflood.atlassian.net/browse/FLS1-246) builds it). v1 behaviour for v1 files does not change. The blob route serves both v1 and v2 files, and refuses only v2 files that are being or have been removed ([Download links](#download-links)). Reopening and resubmission are out of scope for this release (decision of 2026-12-02). Retention, including holds, is deferred and blocks no other story.

Related contracts:

- [initiate-status.md](initiate-status.md): v2 initiate and status (FLS1-257).
- [submission.md](submission.md): submission, and how it and removal share one file state ([FLS1-258](https://eaflood.atlassian.net/browse/FLS1-258)).
- [crm-event.md](crm-event.md): the CRM document event sent for each released file (FLS1-260).
- [blob.md](blob.md): reading a file through a time-limited link (FLS1-262).

All values in the examples are made up.

## Common rules

- **Authentication.** Bearer JWT, as v1. GrantsUI uses its own Cognito client ID. The v2 routes accept GrantsUI's client ID only, and any other caller receives `403`. GrantsUI's client ID is refused on every v1 route. Decision of 2026-12-16 by the SFD lead developer. Enforcing this needs a change to the auth plugin ([blob.md](blob.md#common-rules)).
- **Errors.** Error bodies use the v1 shape: `{ "statusCode", "error", "message" }`. Validation errors also carry `validation` (`source`, `keys`). No message contains a CRN or SBI.
- **What GrantsUI does.**
  - It sends the `submissionId` with the `fileId` on each removal. Agreed by GrantsUI (Ryan Hewitt) on 2026-12-08.
  - It keeps a document on the farmer's list until SFD returns `200`. Agreed by GrantsUI (Ryan Hewitt) on 2026-12-08. CDP Uploader has no view or remove step, so it does not prevent this.
- **One decision at a time.** SFD decides removal, submission and initiate for one application one at a time ([submission.md](submission.md#common-rules)). For one file, removal and submission never both succeed: the first one decided wins.
- **Logs.** Logs may hold the SBI, `submissionId` and file IDs. A CRN in a log is masked. A full CRN is never logged. File names are not logged.

## Remove a file

**`DELETE /api/v2/sbi/{sbi}/submissions/{submissionId}/files/{fileId}`** (decided by SFD). The SBI is in the path, as in submission, and the request has no body.

### Request

| Path parameter | Type | Required | Rule |
|---|---|---|---|
| `sbi` | integer | yes | The SBI of the application, in the v1 `sbi` range: 105000000 to 999999999 inclusive. <!-- sfd-id-check: allow - SBI range limits, not identifiers --> |
| `submissionId` | string | yes | UUID v4 identifying the application. |
| `fileId` | string | yes | UUID v4 identifying the document. |

```http
DELETE /api/v2/sbi/899000001/submissions/550e8400-e29b-41d4-a716-446655440000/files/550e8400-e29b-41d4-a716-446655440001
Authorization: Bearer {accessToken}
```

A value that breaks these rules returns `400`. A path with no SBI does not match the route and returns `404`.

### Which files can be removed

SFD matches the file on `fileId`, `submissionId` and SBI together. CDP Uploader delivers a clean file to the SFD bucket when the scan passes. SFD saves a file record, with its S3 reference, only when CDP Uploader's callback arrives, and the session SFD saved at initiate holds no `fileId`. The stages are those in [initiate-status.md](initiate-status.md#status). A stage belongs to the upload, but SFD decides the outcome from the state of the file named in the request. For example, an upload with one deleted file and one held file reports `held`: removing the held file proceeds as below, and a repeat for the deleted file returns `200`. The outcome for a file in each stage is:

| Stage | What SFD holds | Removal |
|---|---|---|
| `scanning`, `awaiting-callback` | No record of the file. | `404`. Nothing changes. The file can be removed once the stage is `held`. |
| `rejected-by-scanner`, `rejected-by-processor` | A status record only. No file record and no S3 reference. | `404`. |
| `held` | A file record and the object in S3. | Removal, as defined below. |
| `removal-pending` | A file record marked removal-pending. The object may still be in S3. | Removal continues from item 2 of [Failed delete and retry](#failed-delete-and-retry). |
| `removed` | A file record marked deleted. No object in S3. | `200`, the repeat response. |
| `accepted`, `published`, `delivery-failed` | A released file. | `409`. |

### Response

`200 OK`:

```json
{
  "data": {
    "submissionId": "550e8400-e29b-41d4-a716-446655440000",
    "fileId": "550e8400-e29b-41d4-a716-446655440001",
    "deleted": true
  }
}
```

`200` confirms that:

1. the file belongs to the `submissionId` and SBI in the path;
2. S3 has accepted SFD's delete request ([Failed delete and retry](#failed-delete-and-retry));
3. SFD has saved the file as deleted, so submission will not release it and no CRM event will be sent for it.

### Status codes and errors

| Code | When | Caller action | Example `message` |
|---|---|---|---|
| 200 | The file is deleted, or was already deleted (a repeat). | Take the file off the farmer's list. | (no error) |
| 400 | `sbi`, `submissionId` or `fileId` is invalid. | Correct the request. | `fileId must be a valid UUID v4` |
| 401 / 403 | Missing, invalid or unauthorised token. `403` means only that GrantsUI's credentials lack permission for this endpoint. SFD never uses it to show that an application exists. | Correct the token. | As v1. |
| 404 | SFD has no file for this `submissionId`, `fileId` and SBI. The response is the same for a missing file, a file under another application or SBI, a file whose upload is pending and a rejected upload. | If the upload's status is `rejected-by-scanner` or `rejected-by-processor`, SFD holds nothing to delete: take the item off the farmer's list without calling removal. Otherwise keep the item on the list, and request removal only for a file whose status is `held`. | `fileId was not found` |
| 409 | The application is submitted, or the file is accepted, published or delivery-failed. No `code`. | Do not retry. Keep the item on the farmer's list, as it has been submitted or sent to CRM. | `submissionId cannot be used for this request` |
| 503 | SFD could not confirm the deletion. | Keep the file on the farmer's list and request removal again, at an interval and up to a limit agreed with GrantsUI. If GrantsUI stops, the file stays on the list and the farmer can try again. SFD's background retry still finishes the removal. | `Removal could not be completed` |

**Open:** the caller actions for `404` on a rejected upload and for `503`, including the `503` retry interval and limit, are SFD proposals awaiting GrantsUI agreement through FLS1-261.

The `409` carries no `code` and uses the standard `message` agreed for the initiate `409` on 2026-12-08, because no retry can make it succeed. It does not say whether the file was submitted or sent.

### Order of checks

SFD makes the checks in this order and returns the response for the first that applies:

1. authentication (`401` / `403`);
2. request validation (`400`);
3. no file for the `submissionId`, `fileId` and SBI that SFD holds (`404`);
4. the file is already deleted (`200`, repeat response);
5. the application is submitted, or the file is accepted, published or delivery-failed (`409`);
6. delete the file, or continue a removal already pending (see [Failed delete and retry](#failed-delete-and-retry)).

Check 4 comes before check 5. A farmer whose `200` was lost, who then submits, still receives `200` when GrantsUI repeats the removal.

### Repeated requests

- A repeat for a deleted file returns `200` and the same body. It creates no audit event and publishes nothing.
- A repeat never affects another application or SBI.
- A request for a file that is removal-pending continues the removal from item 2 below.

## Failed delete and retry

A removal is retryable until SFD has confirmed it. The caller never resolves an ambiguous S3 outcome. SFD does.

1. Before calling S3, SFD durably marks the file removal-pending. Submission is refused with `409` `REMOVAL_IN_PROGRESS` while any file of the application is removal-pending ([submission.md](submission.md#file-removal-during-submission)).
2. SFD sends S3 a `DeleteObject` request. The bucket is not versioned ([V2 Questions](https://eaflood.atlassian.net/wiki/spaces/SFD/pages/6653053889/V2+Questions), row "S3 bucket versioning"), so a success response means the object is no longer in the bucket, whether or not it existed. No separate check is needed. SFD goes to item 8. <!-- sfd-id-check: allow - Confluence page ID, not a CRN -->
3. If `DeleteObject` does not succeed, SFD acts as below. A `4xx` error, such as `AccessDenied`, proves only that this attempt deleted nothing.

   | S3 result | Earlier attempt with an unknown outcome? | File | Response |
   |---|---|---|---|
   | `4xx` | No | Restored to `held`. | `503` |
   | `4xx` | Yes, and `HeadObject` finds the object | Restored to `held`. | `503` |
   | `4xx` | Yes, and `HeadObject` finds no object | Go to item 8. | `200` |
   | `4xx` and `HeadObject` fails, a `5xx` error, or a timeout | Any | Stays removal-pending, so submission stays refused. The outcome is unknown. | `503` |
4. If SFD has confirmed the deletion but cannot save the deleted state, it returns `503` and the file stays removal-pending.
5. A later request for the file, from GrantsUI or from item 6, repeats from item 2. Every step is safe to repeat.
6. SFD retries unconfirmed removals itself, in the background, with bounded retries and backoff. It does not wait for GrantsUI.
7. When the retries run out, SFD raises a support alert with the SBI, `submissionId` and file ID. The file stays removal-pending and excluded from submission. SFD does not discard or publish it.
8. SFD returns `200` only after the deleted state is saved.
9. Once the removal has succeeded, every later request for the file returns `200` (item 4 in [Order of checks](#order-of-checks)).

A removal-pending or deleted file is never released by submission and never published. Removal cannot complete after submission has committed: it returns `409` and nothing is deleted.

## Download links

SFD issues no new download link for a file from the moment it is marked removal-pending. The blob route serves both v1 and v2 files. v1 files can't be removed, so they behave exactly as before. For a removal-pending or removed v2 file the route returns `404` and issues no link. [FLS1-246](https://eaflood.atlassian.net/browse/FLS1-246) makes this change to the blob route. The v2 read route refuses the same files ([blob.md](blob.md#which-files-can-be-read)).

A link already given out works until it expires or the object is deleted. Deleting the object ends it. Expiry is set by `S3_PRESIGNED_URL_EXPIRY_SECONDS`, 300 seconds by default.

## The deleted file record

SFD keeps the file record after deletion, so that a repeat returns `200` and a repeated callback cannot add the file again. The `file.fileId` index is unique. A callback for a removed file can only be a duplicate, because removal is refused until the first callback is saved. SFD keeps the file deleted and creates nothing.

The record keeps `fileId`, `submissionId`, the SBI, the removal state and the time of deletion. The record SFD saved from the callback also holds the file name and the uploader's CRN, and they stay until the retention rules (FLS1-255) decide otherwise.

## Retention and holds

Retention periods, expiry and holds are deferred under FLS1-255 and block no story. This contract defines no retention behaviour. Removal is allowed until submission and refused after, so a hold does not apply to it in this release.

## Audit and logging

A successful removal must produce one audit event (FLS1-246, step 7):

- `entities`: one entry with `entity` `document`, `action` `deleted` and `entityid` the file ID;
- `accounts`: the SBI only. The event carries no CRN;
- `status`: `success`.

A refused removal (`404` or `409`) and a failed removal (`503`) each produce one audit event per request, built like the existing failure events in [audit-events.md](../../audit-events.md): `entity` `document`, `action` `failed`, `entityid` the file ID, `status` `failure`, `accounts` the SBI only, and `details.reason` naming the cause. A repeat removal that returns `200` produces no event.

## Worked examples

All examples use the application `550e8400-e29b-41d4-a716-446655440000`, tied at initiate to SBI `899000001`. The file `550e8400-e29b-41d4-a716-446655440001` (`field-map.png`) is `held`.

### 1. Remove a held file

```
DELETE /api/v2/sbi/899000001/submissions/550e8400-e29b-41d4-a716-446655440000/files/550e8400-e29b-41d4-a716-446655440001
→ 200 { "data": { "submissionId": "550e8400-e29b-41d4-a716-446655440000",
                  "fileId": "550e8400-e29b-41d4-a716-446655440001", "deleted": true } }
```

GrantsUI takes the file off the list. Submission now releases the other held files only.

### 2. The response was lost

The request in example 1 succeeded but GrantsUI never received `200`. It kept the file on the list, the farmer submitted, and GrantsUI repeats the removal.

```
DELETE /api/v2/sbi/899000001/submissions/550e8400-e29b-41d4-a716-446655440000/files/550e8400-e29b-41d4-a716-446655440001
→ 200 (same body as example 1)
```

Check 4 comes before check 5, so the repeat is not a `409`. It creates no audit event.

### 3. Another application or SBI

```
DELETE /api/v2/sbi/899000002/submissions/550e8400-e29b-41d4-a716-446655440000/files/550e8400-e29b-41d4-a716-446655440001
→ 404 { "statusCode": 404, "error": "Not Found", "message": "fileId was not found" }
```

The response is the same as for a file that does not exist. Nothing about the other application is shown.

### 4. After submission

The file was released and is `accepted`.

```
DELETE /api/v2/sbi/899000001/submissions/550e8400-e29b-41d4-a716-446655440000/files/550e8400-e29b-41d4-a716-446655440001
→ 409 { "statusCode": 409, "error": "Conflict",
        "message": "submissionId cannot be used for this request" }
```

Nothing is deleted. GrantsUI keeps the file on the list.

### 5. S3 unavailable

```
DELETE /api/v2/sbi/899000001/submissions/550e8400-e29b-41d4-a716-446655440000/files/550e8400-e29b-41d4-a716-446655440001
→ 503 { "statusCode": 503, "error": "Service Unavailable", "message": "Removal could not be completed" }
```

The file stays on the list and is removal-pending, so submission returns `409` `REMOVAL_IN_PROGRESS`. SFD retries in the background and GrantsUI requests removal again.

Once S3 is available, the repeat continues from item 2 in [Failed delete and retry](#failed-delete-and-retry):

```
DELETE /api/v2/sbi/899000001/submissions/550e8400-e29b-41d4-a716-446655440000/files/550e8400-e29b-41d4-a716-446655440001
→ 200 (same body as example 1)
```

GrantsUI takes the file off the list. If SFD's background retry finished first, the repeat gets the same `200`.
