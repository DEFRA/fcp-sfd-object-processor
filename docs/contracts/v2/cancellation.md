# Cancel an unused v2 upload session

**Accepted under [FLS1-261](https://eaflood.atlassian.net/browse/FLS1-261).** This contract describes planned behaviour. GrantsUI can clear an unused session created by [initiate](initiate-status.md#initiate), for example after a double click. To delete a held file, use [document removal](removal.md).

## Request

`DELETE /api/v2/sbi/{sbi}/submissions/{submissionId}/uploads/{uploadId}`

Only GrantsUI may call this route with its Cognito bearer token. Use the same required path parameters as [upload status](initiate-status.md#status). The SBI is an integer from 105000000 to 999999999 inclusive. Both IDs are UUID v4 values. Send no body.

```http
DELETE /api/v2/sbi/899000001/submissions/550e8400-e29b-41d4-a716-446655440000/uploads/9fcaabe5-77ec-44db-8356-3a6e8dc51b13
Authorization: Bearer {accessToken}
```

## Order of checks

1. Authenticate the caller and validate the path.
2. Look up the saved upload and match both SBI and `submissionId`. Return the same `404` for a missing session or either mismatch.
3. If already cancelled, return the original `200` even after submission. Keep the cancellation record so retries and late callbacks can be recognised.
4. Refuse with `409` if the application has been submitted or SFD has saved any callback for this session, including a rejection.
5. Only now check CDP Uploader status. Apply the table below.
6. Before committing, recheck the saved state atomically with the cancellation. If another request committed first, apply steps 2 to 4 to the new state. Return success only once cancellation is durable.

| CDP Uploader result | SFD decision |
|---|---|
| `initiated` | Allow cancellation. |
| `pending` or `ready` | Return `409`, including while awaiting a callback. |
| Explicit `404` | Allow cancellation. The upstream record may have expired. This exception requires a matching SFD session with no saved callback. |
| Timeout, connection failure, `5xx` or any unexpected result | Return `503` without cancelling. GrantsUI can retry. |

## Response

A first cancellation and every successful retry return `200 OK` with the same body.

```json
{
  "data": {
    "submissionId": "550e8400-e29b-41d4-a716-446655440000",
    "uploadId": "9fcaabe5-77ec-44db-8356-3a6e8dc51b13",
    "cancelled": true
  }
}
```

GrantsUI stops using the upload URL. SFD records cancellation locally. It cannot revoke the CDP Uploader URL. [Status](initiate-status.md#status) returns `200` with `uploadStatus` and `stage` both `cancelled`, even after submission. Neither a repeat cancellation nor a status read for a cancelled session calls CDP Uploader.

Errors carry `statusCode`, `error` and `message`. Validation errors also carry `validation.source` and `validation.keys`. Messages contain no SBI or CRN.

| HTTP | Cause | GrantsUI action |
|---|---|---|
| 400 | Invalid path parameter | Correct the request. |
| 401 | Missing or invalid token | Obtain a valid token. |
| 403 | Caller is not authorised | Check the client configuration. |
| 404 | Unknown or mismatched SFD session. `uploadId was not found` | Check the identifiers. |
| 409 | Submission, saved callback or upload in progress or complete. `Upload session cannot be cancelled` | Read status. Use removal for a held document before submission. |
| 503 | SFD cannot confirm eligibility or persist the decision. `Cancellation could not be completed` | Retry the same request safely. |

## Concurrent requests and late callbacks

SFD serialises cancellation with [submission](submission.md#what-must-be-complete) for the application. The first committed change wins when a callback races cancellation. CDP Uploader may still report `initiated` while receiving a request.

- If the callback commits first, cancellation returns `409`. Normal callback processing applies.
- If cancellation commits first, SFD acknowledges a later callback, keeps the session cancelled and arranges cleanup of any S3 objects delivered for that session. This applies before and after submission, including duplicate callbacks. No file becomes held, readable or released. SFD creates no CRM outbox entry or CRM event.

## Examples

- If an initiate response times out, GrantsUI can recover the missing ID from `incompleteUploadIds` in the submission conflict. [Worked example](submission.md#6-recovery-after-an-initiate-timeout). Only cancel a known unused session. The list can also include active uploads.
- A farmer has one held document and an unused second session. Submission first returns `409 UPLOADS_INCOMPLETE`. GrantsUI cancels the second session and retries submission. Only the held document is released.
- CDP Uploader has expired the only session. SFD still knows it and has no callback. Cancellation succeeds. Submission now returns `422` because there is no document to release.
- GrantsUI loses the first `200` response. Repeating the same DELETE after other documents have been submitted still returns `200` without another audit event.

## Audit and logging

Follow the [v2 audit catalogue](../../audit-events.md#v2-upload-cancellation). Use entity `upload`, `uploadId` as `entityid`, `submissionId` in details and the request SBI alone in `accounts`. Include no CRN. Audit the first success as `cancelled` and each `404`, `409` or `503` as `failed` with `details.reason`. Authentication failures follow the existing authentication audit. Logs may contain the SBI and both IDs. Omit CRNs, file names, upload URLs and callback payloads.
