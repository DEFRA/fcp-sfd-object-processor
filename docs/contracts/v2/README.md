# v2 contract

**Status: DRAFT, not approved.** GrantsUI and CRM support have not approved the contract. Their approval is gathered through [FLS1-261](https://eaflood.atlassian.net/browse/FLS1-261) and recorded in [V2 Questions](https://eaflood.atlassian.net/wiki/spaces/SFD/pages/6653053889/V2+Questions). Anything not agreed is marked **open**. <!-- sfd-id-check: allow - Confluence page ID, not a CRN -->

Part of the [FLS1-255](https://eaflood.atlassian.net/browse/FLS1-255) contract work. This folder defines how GrantsUI uploads, reads, removes and submits documents through SFD, and what SFD sends to CRM. It builds no endpoint. v1 does not change. The v1 blob route refuses removed v2 files, as [The v1 blob route and removed v2 files](#the-v1-blob-route-and-removed-v2-files) describes.

Decisions and open questions for GrantsUI and CRM support are recorded in the FLS1-261 decision list, [V2 Questions](https://eaflood.atlassian.net/wiki/spaces/SFD/pages/6653053889/V2+Questions) (Confluence, SFD space). <!-- sfd-id-check: allow - Confluence page ID, not a CRN -->

All values in this folder's examples are made up. Examples may show a full synthetic test CRN, such as `9990000003`. Decision of 2026-12-16 by the SFD lead developer. A CRN in a log is masked or not logged ([Logging rules](#logging-rules)).

## Contract files

| Part | File | Ticket | Where it is | SFD review |
|---|---|---|---|---|
| Initiate and status | [initiate-status.md](initiate-status.md) | [FLS1-257](https://eaflood.atlassian.net/browse/FLS1-257) | `main` ([#323](https://github.com/DEFRA/fcp-sfd-object-processor/pull/323), [#340](https://github.com/DEFRA/fcp-sfd-object-processor/pull/340), [#341](https://github.com/DEFRA/fcp-sfd-object-processor/pull/341), [#342](https://github.com/DEFRA/fcp-sfd-object-processor/pull/342), [#344](https://github.com/DEFRA/fcp-sfd-object-processor/pull/344)) | Draft merged 2026-12-15, with later changes merged 2026-12-16 and 2026-12-17. |
| Submission | [submission.md](submission.md) | [FLS1-258](https://eaflood.atlassian.net/browse/FLS1-258) | `main` ([#334](https://github.com/DEFRA/fcp-sfd-object-processor/pull/334), [#344](https://github.com/DEFRA/fcp-sfd-object-processor/pull/344)) | Draft merged 2026-12-15, with later changes merged 2026-12-17. |
| Cancellation | [cancellation.md](cancellation.md) | [FLS1-261](https://eaflood.atlassian.net/browse/FLS1-261) | This contract | Accepted. Implementation pending. |
| Removal | [removal.md](removal.md) | [FLS1-259](https://eaflood.atlassian.net/browse/FLS1-259) | `main` ([#335](https://github.com/DEFRA/fcp-sfd-object-processor/pull/335)) | Draft merged 2026-12-17. |
| Read a file (GrantsUI) | [blob.md](blob.md) | [FLS1-262](https://eaflood.atlassian.net/browse/FLS1-262) | Open pull request [#343](https://github.com/DEFRA/fcp-sfd-object-processor/pull/343). The link works once #343 merges. | In review. |
| CRM document event | [crm-event.md](crm-event.md) | [FLS1-260](https://eaflood.atlassian.net/browse/FLS1-260) | `main` ([#331](https://github.com/DEFRA/fcp-sfd-object-processor/pull/331), [#344](https://github.com/DEFRA/fcp-sfd-object-processor/pull/344)) | Draft merged 2026-12-15, with later changes merged 2026-12-17. |
| Decision list | [V2 Questions](https://eaflood.atlassian.net/wiki/spaces/SFD/pages/6653053889/V2+Questions) <!-- sfd-id-check: allow - Confluence page ID, not a CRN --> | [FLS1-261](https://eaflood.atlassian.net/browse/FLS1-261) | Confluence, SFD space | Kept by SFD. |

Source report: "[fcp-sfd-object-processor] FLS1-227 and FLS1-228: Deferral of submission to CRM and deletion of files", Confluence page 6635749827. The contract follows its Option B, with the departures listed in [Departures from the source report](#departures-from-the-source-report). <!-- sfd-id-check: allow - Confluence page ID, not a CRN -->

## Machine-readable specifications

| File | State |
|---|---|
| [`docs/asyncapi/v2.yaml`](../../asyncapi/v2.yaml) | The v2 CRM document event, written from [crm-event.md](crm-event.md). `sourceSystem` is `grants-ui`. Valid under `@asyncapi/cli` 6.3.1 on 2026-12-16. |
| [`docs/asyncapi/v1.yaml`](../../asyncapi/v1.yaml) | Unchanged. `grants-ui` is not added to the v1 `sourceSystem` values, because v1 does not change. Decision of 2026-12-16 by the SFD lead developer. |
| [`docs/openapi/v1.json`](../../openapi/v1.json) | Regenerated on 2026-12-16 with `npm run generateOpenApiSpec` (`scripts/generate-openapi.js`). The only difference is the `403` description, which the generator gives as `Forbidden` from the response label (`src/api/v1/schemas/responses.js:38-42`). No v1 route changes. |
| [`docs/openapi/v2.json`](../../openapi/v2.json) | **Draft, not approved.** Hand-written for FLS1-262 from the contract files and this README's decisions, covering initiate, status, cancellation, submission, removal and reading a file. Open questions are marked in the specification. Replace it with the generated file once [FLS1-246](https://eaflood.atlassian.net/browse/FLS1-246) and [FLS1-247](https://eaflood.atlassian.net/browse/FLS1-247) build the v2 endpoints and split the generator's v1 and v2 output ([Follow-ups](#follow-ups)). |

## What the contract covers

| Operation | Defined in | Endpoint | State |
|---|---|---|---|
| Initiate an upload | [initiate-status.md](initiate-status.md#initiate) | `POST /api/v2/uploader/initiate` | Draft. `type` and its values are open. |
| Upload status | [initiate-status.md](initiate-status.md#status) | `GET /api/v2/sbi/{sbi}/submissions/{submissionId}/uploads/{uploadId}/status` | Draft. Path and removal stages open (SFD proposals of 2026-12-16). |
| Cancel an unused session | [cancellation.md](cancellation.md) | `DELETE /api/v2/sbi/{sbi}/submissions/{submissionId}/uploads/{uploadId}` | Accepted. Repeats return `200`. |
| Read a file (GrantsUI) | [blob.md](blob.md) (PR #343) | `GET /api/v2/sbi/{sbi}/submissions/{submissionId}/files/{fileId}/blob` | Draft in review. Path open (SFD proposal of 2026-12-16). |
| Submit an application | [submission.md](submission.md#submit) | `POST /api/v2/sbi/{sbi}/submissions` | Draft. Method, path, response and error codes open. |
| Remove a document | [removal.md](removal.md) | `DELETE /api/v2/sbi/{sbi}/submissions/{submissionId}/files/{fileId}` | Draft. Path decided by SFD ([removal.md](removal.md#remove-a-file)). Caller actions for `404` on a rejected upload and for `503` open. |
| CRM document event | [crm-event.md](crm-event.md), [`v2.yaml`](../../asyncapi/v2.yaml) | SNS topic `fcp_sfd_object_processor_events` | Draft. Water Management document types open. |

Missing from the contract:

- **Holding an unmatched v2 callback.** SFD holds a file when either the saved session or the metadata echoed by CDP Uploader (`service` `grants-ui`) says v2. A callback that matches no session takes a new identifier (`resolveJourneyId`, `src/services/journey-correlation-service.js`), so a rule that reads the session alone would queue that file for CRM at once, and that cannot be undone. Source report, Option B and section 9. No contract file defines the rule. FLS1-247 builds it.
- **Audit for initiate, for refused submissions and for a file becoming held.** No contract file defines these events ([Audit events](#audit-events)). v1 audits the callback as `document` `created` (`src/api/v1/callback/index.js`, [audit-events.md](../../audit-events.md)). The action for the v2 callback that holds a file is not decided.
- **Retention and expiry.** The S3 lifecycle rule, requested from CDP through `cdp-tenant-config`, and a matching database expiry for applications never submitted. Source report, section 5. Deferred under FLS1-255 ([removal.md](removal.md#retention-and-holds)).
- **Hold state.** A removed or held file that must be kept, with no link issued and no deletion. Source report, section 3.5 rule 2. Deferred (V2 Questions, "Removal under a retention hold", agreed 2026-12-15).

## Departures from the source report

| Source report | Contract | Decision |
|---|---|---|
| Option B, steps 4 to 6: GrantsUI sends the list of files to keep at submission, and SFD marks and deletes the held files not on it. | Submission carries no file list and releases every held file ([submission.md](submission.md#which-files-are-released)). GrantsUI removes a file before submission through the removal route, which is Option A's delete feature ([removal.md](removal.md)). | Agreed by GrantsUI on 2026-12-08 (V2 Questions, "Confirm: GrantsUI keeps a document on the farmer's list until SFD confirms its deletion"). |
| Section 3.5 rule 2: a hold state on the removed mark. | Deferred. | V2 Questions, "Removal under a retention hold", agreed 2026-12-15. Holds deferred by the decision of 2026-12-02. |
| Section 5: a storage expiry rule with a matching database expiry. | Deferred under FLS1-255. | [removal.md](removal.md#retention-and-holds). |

## Access rules

| Who checks | What | Where it is defined |
|---|---|---|
| SFD | The calling system. Every v2 route needs a bearer JWT. GrantsUI uses its own Cognito client ID. The v2 routes accept GrantsUI's Cognito client ID only. GrantsUI's client ID is refused on every v1 route. Decision of 2026-12-16 by the SFD lead developer. | Common rules of each contract file, and this README. |
| SFD | That the request belongs to the application's SBI. The SBI saved at initiate is compared with the SBI in the path of status, cancellation, submission, removal and reading a file. A mismatch gets the same `404` as an unknown identifier, so the response does not reveal another business's application. | [initiate-status.md](initiate-status.md#matching-the-upload-to-the-application), [submission.md](submission.md#common-rules), [removal.md](removal.md#which-files-can-be-removed), [blob.md](blob.md#which-files-can-be-read). Status, submission and read paths open with GrantsUI. |

SFD does not check the person. It trusts GrantsUI to send the CRN of the signed in user ([submission.md](submission.md#common-rules)). Checking the person is GrantsUI's responsibility and outside this contract. Decision of 2026-12-16 by the SFD lead developer.

`403` means only that the calling system's credentials lack permission for the endpoint. SFD never uses it to show that an application exists.

SFD accepts a Cognito token when its `client_id` is in `AUTH_COGNITO_CLIENT_IDS` (`src/plugins/auth/cognito-options.js:26-30`, `src/config/auth.js:35-40`), and gives every accepted token the same scope (`src/plugins/auth/create-auth-strategy.js:108`). Keeping GrantsUI to the v2 routes, and other callers off them, therefore needs a change to the auth plugin. That change belongs to the work that builds the v2 endpoints. This contract changes no code.

## Audit events

Audit events go to the shared `fcp-audit` topic, as v1 ([audit-events.md](../../audit-events.md)). Each contract file states what `accounts` holds for its events.

| Trigger | Entity | Action | `entityid` | Status | `accounts` | Defined in |
|---|---|---|---|---|---|---|
| A file is released by the first successful submission | `document` | `released` | File ID | `success` | SBI and the submitter's CRN | [submission.md](submission.md#audit). Action name open. |
| GrantsUI reads a file through the v2 read route | `document` | `read` | File ID | `success` | SBI and CRN (the uploader's CRN, as v1) | [blob.md](blob.md#audit-and-logging) (PR #343) |
| First cancellation | `upload` | `cancelled` | Upload ID | `success` | SBI only | [cancellation.md](cancellation.md#audit-and-logging) |
| Cancellation refused (`404`, `409`) or failed (`503`) | `upload` | `failed` | Upload ID | `failure` | SBI only | [cancellation.md](cancellation.md#audit-and-logging). Include `details.reason`. |
| A file is removed | `document` | `deleted` | File ID | `success` | SBI only | [removal.md](removal.md#audit-and-logging) |
| A removal is refused (`404`, `409`) or fails (`503`) | `document` | `failed` | File ID | `failure` | SBI only | [removal.md](removal.md#audit-and-logging). `details.reason` names the cause. |
| `401` or `403` on any route | as v1 | `failed` | as v1 | `failure` | none | [audit-events.md](../../audit-events.md) |

No event is sent for a repeated submission, a repeated cancellation or removal that returns `200`, a refused status read, or a refused file read. A refused status read logs a warning with `event.type` `upload_status_scope_mismatch`, and a refused file read under another SBI or `submissionId` logs `file_read_scope_mismatch` ([initiate-status.md](initiate-status.md#matching-the-upload-to-the-application), [blob.md](blob.md#audit-and-logging)).

## Logging rules

These rules apply to every v2 operation.

- Logs may hold the SBI, `submissionId`, `journeyId`, `uploadId` and file IDs.
- A CRN is masked or not logged. A full CRN is never logged. Decision of 2026-11-26. The mask keeps the last four digits and replaces the rest with `*` (`src/utils/mask-crn.js:6-15`).
- File names and full event payloads are not logged.
- Error messages and `code` values never contain a CRN or SBI.
- The `journeyId` goes in `event.reference` and the `correlationId` in `transaction.id` ([crm-event.md](crm-event.md#tracing)).

## The v1 blob route and removed v2 files

`GET /api/v1/blob/{fileId}` returns `404` and issues no link for a removal-pending or removed v2 file. v1 files cannot be removed and behave as before ([removal.md](removal.md#download-links)). V2 Questions, "Blob link for a removed file", agreed 2026-12-15: "Not a change to v1. The blob route serves both v1 and v2 files. v1 files can't be removed, so they behave exactly as before."

CRM fetches files through this route. The v2 read route ([blob.md](blob.md)) accepts GrantsUI's client ID only, so it does not cover CRM. CRM is assumed to keep the v1 route, and the `url` in the v2 event stays on it ([blob.md](blob.md#crm-and-the-v1-blob-route)). **Open:** whether CRM moves to the v2 read route.

## Decisions of 2026-12-16

Each decision below was made by the SFD lead developer on 2026-12-16, except where an entry names another source.

1. `docs/asyncapi/v1.yaml` matches `main`. `grants-ui` is not added to its `sourceSystem` values, because v1 does not change.
2. Examples may show a full synthetic test CRN. The examples in crm-event.md and submission.md are not masked. Logs follow the [Logging rules](#logging-rules).
3. The v2 event is published to `fcp_sfd_object_processor_events` with `type` `uk.gov.fcp.sfd.document.uploaded`, as v1. The type is the one in the v1 code (`src/messaging/outbound/crm/doc-upload/build-document-upload-message-batch.js:23`), the crm-event.md [example events](crm-event.md#example-events) and fcp-sfd-crm (`src/constants/events.js:5`).
4. The v2 routes accept GrantsUI's Cognito client ID only. GrantsUI's client ID is refused on every v1 route.
5. A file can be removed only once it is held. Status carries `fileId` in every stage, as v1 ([initiate-status.md](initiate-status.md#file-id-before-the-file-is-held)). Removal answers `404` for a file that is not held ([removal.md](removal.md#which-files-can-be-removed)), so GrantsUI offers Remove only for a held file. Decided by SFD and agreed in V2 Questions, "GrantsUI status read before removal", 2026-12-16.
6. Checking the person's permissions is GrantsUI's responsibility and outside this contract.
7. The FRN and reference of the application's first upload, the earliest initiate, go on the CRM event (C11).
8. Every CRM event of an application carries one document type as `crm.caseType`: the type declared at the initiate of the application's first upload that has a released file. One CRM case has one type, as in v1 (C12).
9. A released file can be read after submission. GrantsUI reads it through the v2 read route and CRM through the v1 blob route (C26).
10. GrantsUI reads files through a v2 read route, not the v1 blob route, which does not change. v1 would issue links for removed files and does not check the SBI or `submissionId`. blob.md and the v2 read endpoint come under [FLS1-262](https://eaflood.atlassian.net/browse/FLS1-262).
11. Reading a file answers `503` when the database or S3 fails, as removal and submission do (C25).

## Upload cancellation decision (FLS1-261)

GrantsUI may [cancel an unused upload](cancellation.md). [Status](initiate-status.md#status) stays `cancelled` and [submission](submission.md#what-must-be-complete) skips the session. A later callback triggers cleanup and cannot release a document. If an initiate response is lost, `409 UPLOADS_INCOMPLETE` includes `incompleteUploadIds` so GrantsUI can [recover the missing ID](submission.md#6-recovery-after-an-initiate-timeout).

## Consistency check

Checked on 2026-12-17 against `main` at `6e3a2fb` and blob.md at PR #343 head `99a3903`.

### Submission against removal

| # | Finding | Where | State |
|---|---|---|---|
| C1 | Removal during the virus scan. | submission.md, [What must be complete](submission.md#what-must-be-complete) and [Order of requests](submission.md#order-of-requests). removal.md, [Which files can be removed](removal.md#which-files-can-be-removed). initiate-status.md, [File ID before the file is held](initiate-status.md#file-id-before-the-file-is-held). | Resolved by decision 5. All three files say that removal applies only to a held file, and initiate-status.md keeps `fileId` in every stage. |
| C2 | What a removal during the scan returns, and when the deleted state is confirmed. | submission.md, [Order of requests](submission.md#order-of-requests). removal.md, "Response". | Not applicable. No file is removed during its scan (decision 5). |
| C3 | When the file is restored to `held`. | submission.md, [Order of requests](submission.md#order-of-requests). removal.md, [Failed delete and retry](removal.md#failed-delete-and-retry), item 3. | Consistent. removal.md item 3 defines the restore, including the `HeadObject` check after an earlier attempt with an unknown outcome. submission.md summarises it. |
| C4 | Agreement of the removal path. | removal.md, [Remove a file](removal.md#remove-a-file). submission.md, [Common rules](submission.md#common-rules). | Resolved. removal.md records the path as decided by SFD. The SBI in the submission path is open (V2 Questions, "SBI on submission"). |
| C5 | Status code for a failed database operation or S3 delete. | removal.md, "Status codes and errors". submission.md, [Status codes and errors](submission.md#status-codes-and-errors). | Resolved. Both give `503` only. |
| C6 | Which uploads are complete. | submission.md, [What must be complete](submission.md#what-must-be-complete). initiate-status.md, [Removed files](initiate-status.md#removed-files). | Resolved. submission.md counts `removed` as complete; `removal-pending` is refused with `409` `REMOVAL_IN_PROGRESS`. |
| C7 | Clearing a rejected upload from the farmer's list. | removal.md `404` row. submission.md, [Which files are released](submission.md#which-files-are-released). | Resolved. removal.md tells GrantsUI to take a rejected upload off the list without calling removal. Submission counts the upload as complete and releases nothing from it. |
| C8 | CRN in audit events. The release event carries the submitter's CRN in `accounts`. Removal events carry the SBI only. | submission.md, [Audit](submission.md#audit). removal.md, [Audit and logging](removal.md#audit-and-logging). | Consistent. Each file states one rule for its events. |
| C9 | Agreed points. Both files agree that one decision is made at a time per application, that removal-pending blocks submission with `409` `REMOVAL_IN_PROGRESS`, that removal after submission returns `409` with the standard message, and that a removed file is never released or sent. | submission.md, [File removal during submission](submission.md#file-removal-during-submission). removal.md, "Common rules" and "Failed delete and retry". | Consistent. |

### Submission against the CRM event

| # | Finding | Where | State |
|---|---|---|---|
| C10 | FLS1-255 asked for `grants-ui` in the v1 `sourceSystem` values. crm-event.md says the v1 event contract is unchanged, and v1 initiate accepts only `fcp-sfd-frontend` and `rps-portal` as `service` (`src/api/v1/schemas/uploader-common.js:105`, `src/constants/schemas.js:34`). | crm-event.md, "Related contracts". `docs/asyncapi/v1.yaml`. | Resolved. `v1.yaml` is not changed, so the line in crm-event.md holds. Decision of 2026-12-16 by the SFD lead developer. |
| C11 | Which FRN and reference the event carries. Each initiate sends its own `frn` and `reference`, and SFD does not check that they match between uploads. | crm-event.md, [Application identity and event fields](crm-event.md#application-identity-and-event-fields). initiate-status.md, "Common rules". | Resolved by decision 7. crm-event.md states it. |
| C12 | Which document type is "first declared". | crm-event.md, [Application identity and event fields](crm-event.md#application-identity-and-event-fields). submission.md, [Response](submission.md#response). fcp-sfd-crm `src/services/case.js`. | Resolved by decision 8. In v1 a case comes from one upload (`correlationId` is its `journeyId`, `src/api/v1/callback/index.js:30`), so its events share one type. v2 keeps one type per case by sending the first upload's type on every event. fcp-sfd-crm sets the case queue from the first event it processes (`src/services/case.js:143-149`), so one type gives a queue that does not depend on processing order. crm-event.md and `v2.yaml` state the rule. |
| C13 | Agreed points. `correlationId` is the `submissionId` on every event. `filesInBatch` is the number released. `crn` is the submitter's CRN. `sourceSystem` is `grants-ui`. No event is sent for an application with no documents. | submission.md, [Which files are released](submission.md#which-files-are-released) and [Application with no documents](submission.md#application-with-no-documents). crm-event.md. | Consistent. |
| C14 | CRM must accept `data.frn` before SFD sends it. fcp-sfd-crm rejects unknown keys in `data` (`fcp-sfd-crm/src/api/schemas/inbound.js:10-24`, local clone last commit 2026-12-03). | crm-event.md, [Application identity and event fields](crm-event.md#application-identity-and-event-fields). | Consistent. Depends on [FLS1-266](https://eaflood.atlassian.net/browse/FLS1-266). |

### CRM event against `docs/asyncapi/v2.yaml`

| # | Finding | State |
|---|---|---|
| C15 | Both example events in crm-event.md validate against the `v2.yaml` payload schema, and in both `id` equals `data.file.fileId`. Checked on 2026-12-16 with Ajv 8. A copy with `sourceSystem` `fcp-sfd-frontend` and no `frn` is rejected. | Consistent. |
| C16 | Every example value in `v2.yaml` is taken from crm-event.md, including the synthetic test CRN `9990000003` in `crn` and in `crm.title`. | Consistent. |
| C17 | `v2.yaml` requires `frn` and `filesInBatch`, because crm-event.md says every event carries them. CRM's inbound schema treats `filesInBatch` as optional. | Consistent with crm-event.md. |

### Reading a file against removal, submission and status

| # | Finding | Where | State |
|---|---|---|---|
| C20 | Removal-pending and removed files. Reading returns `404` for both. Removal issues no new link from the moment a file is marked removal-pending, and the v1 route returns `404` for a removed v2 file. | blob.md, "Which files can be read". removal.md, [Download links](removal.md#download-links). | Consistent. |
| C21 | Reading a file removed during its scan. | blob.md, "Which files can be read". | Not applicable. No file is removed during its scan (decision 5). |
| C22 | A removal-pending file stays in the status `form` until deletion is confirmed, but reading it returns `404`. GrantsUI keeps the file on the farmer's list and cannot open it. | initiate-status.md, [Removed files](initiate-status.md#removed-files). blob.md. removal.md, "Common rules". | Consistent by design. GrantsUI omits the link for a removal-pending file. **Open** until GrantsUI confirms it in V2 Questions. |
| C23 | The SBI and `submissionId` in the path. Reading checks both against the values saved at initiate and answers a mismatch with the same `404` as an unknown identifier, as status, submission and removal do. | blob.md, "Common rules". initiate-status.md, [Matching the upload to the application](initiate-status.md#matching-the-upload-to-the-application). submission.md, [Common rules](submission.md#common-rules). removal.md, [Which files can be removed](removal.md#which-files-can-be-removed). | Consistent. The status, submission and read paths are open with GrantsUI. The removal path is decided by SFD. |
| C24 | CRN in audit `accounts`. A read carries the uploader's CRN, as v1 per-upload events do. A release carries the submitter's CRN. A removal carries the SBI only. | blob.md, "Audit and logging". submission.md, [Audit](submission.md#audit). removal.md, [Audit and logging](removal.md#audit-and-logging). | Consistent. Each file states one rule for its events. |
| C25 | Failure code when the database or S3 fails, for reading, removal and submission. | blob.md, "Status codes and errors". removal.md, "Status codes and errors". submission.md, [Status codes and errors](submission.md#status-codes-and-errors). | Resolved by decision 11. All three answer `503`. |
| C26 | Reading after submission. blob.md serves released files (`accepted`, `published`, `delivery-failed`). | blob.md, "Which files can be read". submission.md. | Resolved by decision 9. |
| C27 | The event `url`. crm-event.md examples use `/api/v1/blob/{fileId}`. blob.md assumes CRM keeps that route. | crm-event.md, [Example events](crm-event.md#example-events). blob.md, "CRM and the v1 blob route". `v2.yaml` `url`. | Consistent, given the assumption. |

### Status

| # | Finding | Where | State |
|---|---|---|---|
| C28 | Status reads the saved session for the SBI check before calling CDP Uploader. A failed read answers `503`, as initiate, submission, removal and reading do. | initiate-status.md, [Status codes and errors](initiate-status.md#status-codes-and-errors-1). | Consistent. |

## Follow-ups

The contract files define no code. Option B of the source report needs the following before it is complete.

1. The v2 initiate, status, submission, removal and read routes ([FLS1-246](https://eaflood.atlassian.net/browse/FLS1-246), [FLS1-247](https://eaflood.atlassian.net/browse/FLS1-247)), with v1 unchanged.
2. Recording v2 on the session and in the echoed metadata, and holding the file if either says v2.
3. The held state in the callback path in place of queuing to the outbox, and release at submission with one `correlationId` and the correct `filesInBatch`.
4. The removed mark and the delete as a service separate from the route, so that a later caseworker route can reuse them (source report, section 3.5 rule 3).
5. The v1 blob route returning `404` for removal-pending and removed v2 files.
6. The auth plugin change that keeps GrantsUI's client ID to v2 and other callers off v2.
7. Audit events for held, released, deleted, failed and read.
8. The hold state and the storage expiry rule with a matching database expiry. Both are deferred and need tickets.
9. Tests that no new log line carries a CRN (source report, section 9).
10. External dependencies: FLS1-261 approvals from GrantsUI and CRM support, [FLS1-266](https://eaflood.atlassian.net/browse/FLS1-266) (CRM accepts `data.frn`), the Water Management CRM document types, and the CDP lifecycle rule request.
11. Splitting `scripts/generate-openapi.js` into v1 and v2 output, then replacing the hand-written `v2.json`.
