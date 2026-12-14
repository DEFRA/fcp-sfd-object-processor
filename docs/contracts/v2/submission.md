# v2 contract: submit an application

**Status: DRAFT.** This document is part of the FLS1-255 contract work and defines a proposed contract only; no endpoint is built here. v1 does not change. Anything not agreed is marked **open**. Questions for GrantsUI and CRM support are raised only through FLS1-261 and recorded in its decision list in the SFD Confluence space.

Part of the FLS1-255 contract work. This document defines the contract only; no v2 endpoint is built yet. v1 does not change. File removal is covered by FLS1-259; this contract defines only how removal interacts with submission. Reopening or amendment is outside this contract's scope.

All values in examples are made up.

## Purpose and common rules

An application can have several uploads. Initiate associates every upload's `submissionId` with one SBI. A `submissionId` must not be reused for a different SBI. Submission uses that stored association to act only on uploads belonging to the application and its SBI; the submission request does not carry an SBI.

The authenticated calling system is trusted to supply the signed-in submitter's CRN. SFD authenticates the calling system, not the person, and does not independently verify that the CRN belongs to the person. The request CRN is the source of the CRN on every released file. SFD never uses a CRN stored on an upload for a CRM event.

The proposed authorization is the v2 bearer-token authentication used by the other v2 operations. A submission produces one CRM document event per released file. SFD creates the release records and outbox entries atomically; delivery to SNS and CRM is asynchronous. A successful response means the files were accepted for release, not that CRM received them or created a case.

## Submit

**Proposed method and path: `POST /api/v2/submissions` — open pending agreement through FLS1-261.**

### Request

The body contains exactly these fields. Unknown fields are rejected. There is no file list or SBI in the request.

| Field | Type | Required | Rule |
|---|---|---|---|
| `submissionId` | string | yes | UUID v4 identifying the application; it must have been associated with one SBI by initiate. |
| `crn` | integer | yes | 10 digits. The signed-in submitter's CRN as asserted by the authenticated calling system. |

Example:

```http
POST /api/v2/submissions
Content-Type: application/json

{
  "submissionId": "550e8400-e29b-41d4-a716-446655440000",
  "crn": 9990000001
}
```

### Preconditions and file selection

GrantsUI must not submit until every upload it initiated for the application is complete. For SFD, that means every upload session associated with the `submissionId` has a persisted final scan/callback outcome; a session that is still scanning, awaiting its callback, or being processed is not complete. If any session is incomplete, SFD rejects the submission without releasing any files.

On the first valid submission, SFD selects every file belonging to that `submissionId` and its stored SBI whose callback is persisted and whose scan result is clean. These are the files reported as `held` by the v2 status contract. SFD releases all such files once, and no files from another application or SBI. Rejected files are not released. A file removed before the submission is committed is not released.

SFD atomically records the application as submitted and creates one outbox entry per selected file. The application's release set is fixed by that operation. Each released event carries the request's submitter CRN; an upload's CRN is never substituted. **Open:** confirm with CRM support through FLS1-261 that the v2 document events use the application's `submissionId` as their shared `correlationId` so CRM groups the files into one case (FLS1-260 owns the event contract).

### Response

`200 OK` means the submission was accepted and its release entries were committed. The response lists every file selected for release. It does not claim that SNS or CRM has received those files.

```json
{
  "data": {
    "submissionId": "550e8400-e29b-41d4-a716-446655440000",
    "alreadySubmitted": false,
    "filesReleased": [
      {
        "fileId": "123e4567-e89b-12d3-a456-426655440001",
        "fileName": "evidence.pdf"
      }
    ]
  }
}
```

For a repeated request after a successful submission, SFD returns `200 OK`, sets `alreadySubmitted` to `true`, and returns the same `filesReleased` list recorded by the first request. It creates no new outbox entries and publishes no duplicate document events. This also lets a caller retry safely if the first response was lost.

The first successful request's CRN is fixed for the release set. A repeat, including one carrying a different CRN, does not change the CRN on any released file or create new events.

**Open:** agree the response envelope and whether the repeat response returns the original file list or an explicit empty list. In either form, the repeat must indicate the prior submission and must not release or publish any file again.

### Status codes and errors

Error bodies use the v1 shape: `{ "statusCode", "error", "message" }`. Validation errors also include `validation` (`source`, `keys`). Messages do not contain a CRN or SBI.

| Code | When | Example `message` |
|---|---|---|
| 200 | First successful submission, or repeat of a successful submission. First request commits the release set; a repeat creates no new release entries. | — |
| 400 | Invalid JSON or body; missing, extra, malformed, or invalid `submissionId`/`crn`. No files are released. | `Invalid submission request` |
| 401 / 403 | Missing, invalid, or unauthorized calling-system token. No files are released. | `Authentication is required` / `You are not authorized to submit this application` |
| 404 | `submissionId` is unknown to SFD. No files are released. | `submissionId was not found` |
| 409 | At least one associated upload is incomplete. No files are released and the application is not marked submitted; retry after upload completion. | `All uploads must be complete before submission` |
| 409 | `submissionId` is associated with an inconsistent application/SBI record. No files are released. The response does not disclose the SBI. | `submissionId cannot be used for this request` |
| 422 | There are no documents to release. No submission is recorded and no CRM event is created. | `No documents are available for submission` |
| 500 / 503 | SFD cannot complete the database transaction. No partial release set is committed. A retry is safe; if the transaction committed but the response was lost, the retry follows the repeated-submission behavior. | `Submission could not be completed` |

Example messages are proposals to illustrate the error response shape; they are not agreed wording. **Open:** agree the exact error codes, messages and machine-readable error identifiers. The no-documents behavior and the 422 response remain **open** until GrantsUI confirms the rule in the FLS1-261 decision list.

## Repeated submission

A successful submission is final for its `submissionId`. Repeating it is an idempotent read of the recorded submission result: return `200`, identify it as already submitted, and do not create or publish new events. The response's file list represents the original release set, not a new release.

An unsuccessful submission (for example, because an upload is incomplete) does not mark the application submitted and creates no release entries. The caller may retry after resolving the condition. If two submit requests race, only one transaction records the release set; the other observes that result and follows the repeated-submission behavior.

After successful submission, initiate must reject any new upload for that `submissionId`; it must not expand the fixed release set.

## Application with no documents

An application with no documents is never submitted: GrantsUI does not send a submission request, and SFD sends no CRM event for it. This is a GrantsUI responsibility in delivery scope, story 1. SFD's defensive behavior for a request that has no documents to release is `422`; it records no successful submission and creates no outbox entries.

**Open:** the rule and GrantsUI responsibility remain **open** until GrantsUI confirms them in the FLS1-261 decision list. FLS1-260's CRM event contract must refer to this rule.

## Scan result arriving after submission

GrantsUI must wait for every upload to complete, and SFD must reject a submission while any associated upload session is incomplete. Therefore a scan result still in progress cannot be part of a successful submission.

If a callback or scan result nevertheless arrives after SFD has committed a successful submission, it must not create a release entry or a CRM event, and it must not change the recorded release set. **Open:** agree how SFD records and responds to this unexpected late result, and whether it is surfaced for reconciliation, through FLS1-261.

## File removal during submission

Submission and removal must arbitrate on the same file state so that a file cannot be both released and deleted:

- If removal commits first, the file is excluded from `filesReleased` and has no CRM outbox entry. The removal succeeds (`204` proposed; removal endpoint path and response schema are owned by FLS1-259).
- If submission commits first, the file is in the recorded `filesReleased` list and has its release entry. Removal fails with `409 Conflict` and does not delete the file (`409` proposed; endpoint details are owned by FLS1-259).
- Submission and removal serialize their state changes per file. If removal wins, submission may commit the remaining eligible files; if no files remain to release, it returns the no-documents response and does not mark the application submitted. If submission wins, removal fails as described above.

The database operation implementing this rule must be atomic with the release-entry creation. **Open:** agree the removal endpoint, exact response bodies, and shared atomic state transition with FLS1-259 before implementation.

## Open items

| Item | Owner / reference | Status |
|---|---|---|
| Submission method/path, response envelope, and exact error identifiers | FLS1-261 decision list | **Open** |
| Repeat response file-list shape | FLS1-261 decision list | **Open** |
| `submissionId` as the shared event `correlationId` | CRM support through FLS1-261; event contract FLS1-260 | **Open** |
| No-documents rule and GrantsUI responsibility | GrantsUI through FLS1-261; delivery scope story 1 | **Open** |
| Handling and response for a scan/callback arriving after submission | FLS1-261 decision list | **Open** |
| Removal endpoint, responses, and atomic arbitration | FLS1-259 | **Open** |
