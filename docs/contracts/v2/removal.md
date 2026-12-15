# V2 document removal contract

**Status:** Draft

This contract defines removal of a document before application submission. It does not implement or change an endpoint.

Related work:

- FLS1-257: initiate and status
- FLS1-258: submission
- FLS1-259: removal before submission
- FLS1-260: CRM event
- FLS1-261: open contract decisions

## Endpoint

```http
DELETE /api/v2/sbi/{sbi}/submissions/{submissionId}/files/{fileId}
Authorization: Bearer {accessToken}
```

### Parameters

| Name | Location | Required | Rule |
|---|---|---:|---|
| `submissionId` | Path | Yes | UUID v4 for the application |
| `fileId` | Path | Yes | UUID v4 for the document |
| `sbi` | Path | Yes | Integer SBI for the selected business, from 105000000 to 999999999 inclusive <!-- sfd-id-check: allow - SBI boundary values, not identifiers --> |
| bearer token | Header | Yes | GrantsUI client credentials accepted by SFD |

SFD checks the file against the `submissionId`, `fileId` and `sbi` identifiers. The request must not identify or expose a different application.

A request with an invalid UUID or an SBI outside 105000000 to 999999999 inclusive is a bad request. <!-- sfd-id-check: allow - SBI boundary values, not identifiers -->

## Success response

A successful or repeated successful delete returns `200 OK`:

```json
{
  "data": {
    "submissionId": "550e8400-e29b-41d4-a716-446655440001",
    "fileId": "550e8400-e29b-41d4-a716-446655440002",
    "deleted": true
  }
}
```

The success response confirms that SFD has:

1. confirmed that the file belongs to the requested SBI and application;
2. deleted or found already deleted the document object from S3; and
3. marked the file as deleted so it cannot be included in submission or sent to CRM.

A confirmed deletion is the point at which GrantsUI removes the document from the farmer's list. GrantsUI has agreed to wait for SFD's successful `200 OK` response before removing the item.

GrantsUI must keep the document in the farmer's list while the delete is pending or failed. It must remove the document only after receiving the success response above.

## Repeated requests

Deleting the same `submissionId`, `fileId` and SBI again is safe.

- The first successful request removes the S3 object and confirms deletion.
- If the caller retries after an ambiguous or timed-out successful request, SFD records the already-deleted state and returns the same `200` success response.
- The repeated request must not create a second audit event or publish the deleted file.
- A retry must have no effect on a different application or SBI.

## Checks

SFD refuses the delete when:

- `submissionId` is not a UUID v4;
- `fileId` is not a UUID v4;
- `sbi` is missing or outside the accepted SBI range;
- the file does not belong to the requested application;
- the SBI does not match the SBI stored at initiate;
- the application has been submitted; or
- the file has been accepted or sent to CRM.

A file not found for the supplied `submissionId`, `fileId` and `sbi` combination returns `404` and is indistinguishable from a file that belongs to another application or SBI. The response must not reveal which condition applied or identify the other application. `403` is reserved for lack of permission to use the endpoint and does not reveal whether an application exists.

A file that was submitted or sent to CRM is refused with `409 Conflict`. Repeated removal after a successful deletion is not a conflict.

## Status codes and errors

| Status | Meaning | Caller action |
|---|---|---|
| `200 OK` | Deleted or already deleted; safe for GrantsUI to remove the file from its list | Remove it from the displayed list |
| `400 Bad Request` | Invalid `submissionId`, `fileId` or `sbi`, or an invalid path | Fix the request; do not retry unchanged |
| `401 Unauthorized` | Bearer token is missing or invalid | Obtain a valid token and retry |
| `403 Forbidden` | GrantsUI's credentials do not have permission for the removal endpoint | Do not retry unchanged; report the integration permission error |
| `404 Not Found` | No matching file for this application and SBI | Do not reveal another application; stop for that item |
| `409 Conflict` | The application is submitted, another submissionId/SBI rule prevents the delete, or the file is already sent | Do not retry. Keep the item on the farmer's list, as it has been submitted or sent to CRM. |
| `503 Service Unavailable` | S3 or the object processor could not complete the delete | Keep the file on the farmer's list and retry safely |
| `500 Internal Server Error` | Unexpected failure; deletion outcome is not confirmed | Keep the file on the farmer's list and retry safely |

The standard V2 conflict response is:

```json
{
  "statusCode": 409,
  "error": "Conflict",
  "message": "submissionId cannot be used for this request"
}
```

It has no machine-readable `code`. The response must not say whether it is submitted or sent, and must not reveal the other SBI or application. `403` is used only for credential or endpoint permission; it is not used to reveal whether a particular application exists.

For `503` and `500`, no success has been confirmed and the caller must treat the delete as not complete.

## Failed delete and retry

A delete failure is retryable only when SFD has not confirmed success.

Before calling S3, SFD must durably set a removal-pending state for the file and serialize it with submission. Submission is refused with `409 Conflict` if any file for the application is removal-pending or its delete outcome is unresolved. GrantsUI must stop submission and allow the user to retry or finish the removal.

SFD must reconcile S3 deletion and persist the deleted state safely:

1. Before calling S3, SFD durably excludes the file from submission and creates an auditable removal-pending state. This state remains in force until the S3 outcome is reconciled.
2. If S3 confirms that the object was not deleted or a confirmed non-deletion is reconciled, SFD restores submission eligibility and reports a retryable `503` for the operational failure.
3. If S3 deletion fails or times out without a confirmed non-deletion, SFD returns `503` and retains the removal-pending state. A retry reconciles the outcome; it does not restore the file to submission eligibility while reconciliation is incomplete.
4. If S3 reports that the object is absent, SFD completes the tombstone because the object cannot be published or retrieved.
5. If S3 was deleted but SFD cannot persist the completed tombstone, SFD returns `500` or `503`, retains the removal-pending state and an auditable retry state, and retries tombstone completion.
6. A background SFD reconciliation process automatically retries incomplete deletes and tombstones. Retry attempts are bounded and use backoff.
7. When bounded retries are exhausted, SFD raises a support alert with the application, SBI and file identifiers. It does not discard or publish the file while reconciliation remains unresolved.
8. A successful `200` is returned only after the completed deleted state is durably persisted.
9. Once the request succeeds, every later retry with the same identifiers returns `200` because the delete is idempotent.

The removal-pending state and completed tombstone must prevent the outbox publisher and submission endpoint from publishing or returning a deleted or potentially deleted file. Submission must not restore a removal-pending file.

The S3 deletion and MongoDB state update must not allow a retry to publish a removed file.

## Submission and sent-file rules

Removal is allowed before submission only while the file is held and not sent.

- `held`: the file may be removed.
- `accepted`: submission has started; removal is refused.
- `published`: SFD passed the file to the event system; removal is refused.
- `delivery-failed`: delivery to CRM could not complete; removal remains refused after submission.

The delete endpoint and submission endpoint must serialize their decisions. If submission wins, delete returns `409`. If delete wins, submission does not include the deleted file. The exact submission and late-scan behaviour is defined in FLS1-258.

## Download links

A removed file gets no new download link. If the blob endpoint is asked for a removed file, it returns `404 Not Found`.

A presigned URL already given to a caller remains usable until it expires or the S3 object is deleted. SFD does not claim that S3 object deletion revokes an already issued browser or application link immediately.

## Retention and holds

Retention periods and held-file expiry are deferred under FLS1-255 and block no removal story. No retention or hold behaviour is defined by this draft.

## Audit and logging

A successful delete should produce an audit event for `document` with action `deleted` and the file ID.

Logs and audit events may contain the SBI and file ID. A CRN must be masked or omitted.

No log or response may include file details, application details or PII belonging to a different SBI or application.

## Open decisions

- **Response shape:** This draft proposes `200` with `data.deleted: true`. GrantsUI and SFD must agree the shape before implementation. Status: open.
- **Retention/holds:** owner and expiry rules remain deferred. Status: open.

## Virus-check states

A removal request may be made while a file is waiting for a virus check or after the virus check has failed.

- **Pending virus check:** SFD sets removal-pending immediately. If the CDP callback arrives after deletion starts, SFD must leave the file deleted and must not create an outbox entry or make it downloadable. When S3 confirms that no object exists or the deletion is reconciled, SFD completes the tombstone and returns `200`.
- **Virus-check failed:** SFD may complete deletion even if no clean S3 object exists. SFD records the tombstone and returns `200`; it must not publish or return a presigned URL.
- **Virus-check complete and clean:** normal removal applies while the file remains `held`.
- **Accepted, published or delivery-failed:** removal is refused with `409`; virus state does not change the submitted-file rule.

A late callback for a removed or removal-pending file must not restore it or cancel an unrelated successful submission.
