# v2 contract: CRM document event

**Status: DRAFT.** Unconfirmed points are marked **open**. All values in the
examples are made up.

This document defines the v2 document event sent by the Object Processor to
CRM when GrantsUI submits an application. It describes the contract only.
Runtime code and both v1 integrations remain unchanged.

## Application identity and event fields

- `correlationId` is the application's `submissionId`, a UUID v4. Every file
  released for the application uses the same value. Do not create a new value
  for an individual file or delivery.
- `id` and `data.file.fileId` are the file's UUID v4. They match each other and
  remain unchanged if the event is resent.
- `data.filesInBatch` is the number of files released for the application.
  It is not the number in one upload callback. It is the intended release
  count, not proof that CRM received every file. CRM accepts only a positive
  integer when this field is present.
- Every event of the application carries one document type as
  `data.crm.caseType`: the type declared at the initiate of the earliest upload
  of the application that has a released file. Types declared on other uploads
  are not sent. The declared types are inputs to SFD. They are
  not fields in the event's `data`.
- One type per application gives one type per CRM case, as in v1, where a case
  comes from one upload and its events share that upload's type
  (`src/api/v1/callback/index.js:30`,
  `src/messaging/outbound/crm/doc-upload/build-document-upload-message-batch.js:29`).
  The case queue does not depend on the
  order in which CRM processes the events. Decision of 2026-12-16 by the SFD
  lead developer.
- Every event carries the submitter's CRN as `data.crn`. It does not carry the
  CRN of the person who uploaded an individual file. The application's SBI,
  FRN, reference, and `submissionId` are the same across its events.
- The FRN and reference are those sent on the application's first upload, the
  earliest initiate. SFD does not check that later uploads send the same values.
  Decision of 2026-12-16 by the SFD lead developer.
- The submitter's CRN is the case contact and the SBI is the organisation.
  Agents have contact records in CRM and follow the same rule. Agreed by CRM
  support on 2026-12-10 and recorded in the
  [V2 Questions](https://eaflood.atlassian.net/wiki/spaces/SFD/pages/6653053889/V2+Questions)
  decision list.
- `data.sourceSystem` is `grants-ui`.
- Every event carries the application's FRN as `data.frn`, as received on
  v2 initiate, where `frn` is required as in v1. CRM accepts `data.frn` and
  does not use it to find the organisation (FLS1-266).
  CRM's inbound schema rejects unknown keys in `data`, so CRM must accept
  `frn` before SFD sends it.
- Do not add a `journeyId` field to the event or its `data`.

An application with no documents is never submitted. GrantsUI does not
submit one, so SFD sends no CRM event for it, and no event carries a
`filesInBatch` of zero, which CRM rejects. This GrantsUI responsibility is
**open** until GrantsUI confirms it in the
[V2 Questions](https://eaflood.atlassian.net/wiki/spaces/SFD/pages/6653053889/V2+Questions)
decision list. [FLS1-258](https://eaflood.atlassian.net/browse/FLS1-258) states
it in `submission.md`.

The title is built when the message is built, using the application reference,
the submitter's CRN, and that day's date:

`<reference> - CRN <submitter CRN> - <DD/MM/YYYY>`

## Example events

The application is submitted by CRN `9990000003`. Two files are released
for it:

| File | Uploaded by (CRN) | Declared type | Upload |
|---|---|---|---|
| soil-analysis.pdf | 9990000001 | GS_Water_Management_Claim_Evidence | 1 |
| field-map.png | 9990000002 | CS_Agreement_Evidence | 2 |

The two files come from different uploads and declare different types.
soil-analysis.pdf comes from the first upload. Both events carry its type,
`GS_Water_Management_Claim_Evidence`, whatever order they are delivered in.
`CS_Agreement_Evidence` is not sent.

Both events describe files released for the same application. They have
different file IDs and the same correlation ID, count, SBI, FRN, submitter's CRN,
reference, and case type.

```json
{
  "id": "11111111-1111-4111-8111-111111111111",
  "source": "fcp-sfd-object-processor",
  "specversion": "1.0",
  "type": "uk.gov.fcp.sfd.document.uploaded",
  "datacontenttype": "application/json",
  "time": "2026-12-09T10:15:00.000Z",
  "data": {
    "crn": 9990000003,
    "sbi": 899000001,
    "frn": 1100000001,
    "crm": {
      "caseType": "GS_Water_Management_Claim_Evidence",
      "title": "WM-2026-0042 - CRN 9990000003 - 09/12/2026"
    },
    "file": {
      "fileId": "11111111-1111-4111-8111-111111111111",
      "fileName": "soil-analysis.pdf",
      "contentType": "application/pdf",
      "url": "https://example.test/api/v1/blob/11111111-1111-4111-8111-111111111111"
    },
    "correlationId": "550e8400-e29b-41d4-a716-446655440000",
    "sourceSystem": "grants-ui",
    "submissionId": "550e8400-e29b-41d4-a716-446655440000",
    "filesInBatch": 2
  }
}
```

```json
{
  "id": "22222222-2222-4222-8222-222222222222",
  "source": "fcp-sfd-object-processor",
  "specversion": "1.0",
  "type": "uk.gov.fcp.sfd.document.uploaded",
  "datacontenttype": "application/json",
  "time": "2026-12-09T10:15:00.000Z",
  "data": {
    "crn": 9990000003,
    "sbi": 899000001,
    "frn": 1100000001,
    "crm": {
      "caseType": "GS_Water_Management_Claim_Evidence",
      "title": "WM-2026-0042 - CRN 9990000003 - 09/12/2026"
    },
    "file": {
      "fileId": "22222222-2222-4222-8222-222222222222",
      "fileName": "field-map.png",
      "contentType": "image/png",
      "url": "https://example.test/api/v1/blob/22222222-2222-4222-8222-222222222222"
    },
    "correlationId": "550e8400-e29b-41d4-a716-446655440000",
    "sourceSystem": "grants-ui",
    "submissionId": "550e8400-e29b-41d4-a716-446655440000",
    "filesInBatch": 2
  }
}
```

The uploaders' CRNs `9990000001` and `9990000002` do not appear in these
events. Both events use the submitter's CRN, `9990000003`.

`GS_Water_Management_Claim_Evidence` is an assumed example from the configured
allowed values. Water Management needs new CRM document types. Their values
and routing rules are **open** until RPA confirms them. See
[Open questions](#open-questions).

## Resends

A resend on a later day keeps the event `id` and `data.file.fileId`. The
rebuilt title uses the date of that resend. For example, an event first built
on `09/12/2026` and resent on `10/12/2026` keeps its file IDs and changes the
title date from `09/12/2026` to `10/12/2026`. CRM does not update a case it has
already created, so the existing case title does not change.

## Tracing

At release, SFD logs each upload's `journeyId` with the application's
`correlationId`. Use the existing ECS fields `event.reference` for the
`journeyId` and `transaction.id` for the `correlationId`. Logs may hold the SBI
and file IDs. A CRN is masked; a full CRN is never logged. Do not log file
names or the full event payload. This is a contract requirement; the logging implementation is
part of FLS1-247. The event carries `correlationId` in `data`; `journeyId`
belongs in logs and not in the event.

## CRM schema limits

The CRM inbound schema requires a UUID v4 `correlationId` and `file.fileId`.
It accepts a positive integer `filesInBatch` and any non-empty `sourceSystem`.
It rejects unknown keys in `data`. A successful schema check establishes
shape compatibility only. It does not prove that CRM can create a case.
Case creation also depends on a contact for the CRN, a business for the SBI,
and a CRM document type record for the case type. A CRN without a contact
prevents case creation. Check the required contact records in each environment
before release.

## Open questions

Open questions for GrantsUI and CRM support are recorded in the SFD
[V2 Questions](https://eaflood.atlassian.net/wiki/spaces/SFD/pages/6653053889/V2+Questions)
decision list.

| Question and owner | Draft position |
|---|---|
| What are the CRM values of the new Water Management document types, and their routing rules? RPA, through GrantsUI ([FLS1-261](https://eaflood.atlassian.net/browse/FLS1-261)). | **Open** until RPA confirms. The examples use one assumed type, `GS_Water_Management_Claim_Evidence`. CRM support activate each new type through a MyIT Routine Request before testing and before release. The same values are added to `CDP_UPLOADER_DOCUMENT_TYPES` in every environment. |

## Related contracts

- [v1 document event](../../asyncapi/v1.yaml)
- [blob.md](blob.md#crm-and-the-v1-blob-route): why the event `url` stays on the v1 blob route.

The v1 event contract and CRM's outbound event contract are unchanged.
