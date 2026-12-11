# fcp-sfd-object-processor

![Publish](https://github.com/defra/fcp-sfd-object-processor/actions/workflows/publish.yml/badge.svg)
[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=DEFRA_fcp-sfd-object-processor&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=DEFRA_fcp-sfd-object-processor)
[![Coverage](https://sonarcloud.io/api/project_badges/measure?project=DEFRA_fcp-sfd-object-processor&metric=coverage)](https://sonarcloud.io/summary/new_code?id=DEFRA_fcp-sfd-object-processor)
[![Maintainability Rating](https://sonarcloud.io/api/project_badges/measure?project=DEFRA_fcp-sfd-object-processor&metric=sqale_rating)](https://sonarcloud.io/summary/new_code?id=DEFRA_fcp-sfd-object-processor)

## Overview

This service is part of the [Single Front Door (SFD) project](https://github.com/DEFRA/fcp-sfd-core).

The object processor is a REST API and messaging gateway that processes file upload metadata for the SFD service. It receives callbacks from [CDP Uploader](https://github.com/DEFRA/cdp-uploader) after files are scanned and uploaded to S3, persists the metadata to MongoDB, and reliably publishes events to AWS SNS using the [Transactional Outbox pattern](https://microservices.io/patterns/data/transactional-outbox.html). Downstream consumers (CRM, audit service) subscribe to these events to create cases and track submissions.

## Architecture

### Data Flow

```mermaid
sequenceDiagram
    participant C as Client
    participant U as CDP Uploader
    participant API as Object Processor API
    participant DB as MongoDB
    participant BG as Outbox Processor
    participant SNS as AWS SNS
    participant CRM as CRM Service

    C->>API: POST /api/v1/uploader/initiate
    API->>U: Initiate upload (server-side S3 and callback config)
    API->>DB: Insert session (uploadId + metadata)
    API-->>C: uploadId, uploadUrl, statusUrl
    C->>U: POST file to uploadUrl
    Note over U: Virus scan, then upload to S3
    U->>API: POST /api/v1/callback (file metadata)
    API->>DB: Transaction: insert metadata + outbox entries
    DB-->>API: Acknowledged
    API-->>U: 201 Created
    API->>SNS: Audit event (document/created)
    loop Every 30s (outboxIntervalMs)
        BG->>DB: Claim entries (PENDING, or PROCESSING with expired lease)
        DB-->>BG: Claimed entries, status → PROCESSING
        BG->>SNS: Publish CloudEvents (batches of 10)
        SNS-->>BG: Per-entry results
        BG->>DB: SENT, or retry as PENDING / PERMANENT_FAILURE
    end
    SNS->>CRM: Deliver uk.gov.fcp.sfd.document.uploaded
    CRM->>API: GET /api/v1/blob/{fileId} for a presigned URL
```

### Outbox entry lifecycle

An entry is claimed under a time-bound lease, so a worker that dies mid-publish does not strand its entries. Once `attempts` reaches `OUTBOX_MAX_ATTEMPTS` a failure becomes terminal rather than retrying indefinitely.

```mermaid
%%{init: {'flowchart': {'nodeSpacing': 100, 'rankSpacing': 130}}}%%
flowchart LR
    S([callback persists entry]) --> P[PENDING]
    P -->|claimed,<br/>attempts incremented| PR[PROCESSING]
    PR -->|published to SNS| SE[SENT]
    PR -->|publish failed,<br/>attempts below max| P
    PR -->|publish failed,<br/>attempts reached max| PF[PERMANENT_FAILURE]
    PR -->|lease expired,<br/>reclaimed by<br/>another worker| PR
    SE --> E([done])
    PF -->|audit event,<br/>terminal failure logged| E
```

### Layered Architecture

```
src/api/          → Routes, handlers, Joi validation schemas
src/services/     → Business logic, transaction management, orchestrates repos
src/repos/        → Database operations (accept session for transactions)
src/data/         → MongoDB client
src/s3/           → S3 client
src/http/         → Outbound HTTP client with retry policy
src/messaging/    → SNS publishing (outbound) and client (sns)
src/plugins/      → Hapi plugins (Entra and Cognito JWT auth)
src/config/       → Convict configuration, split by concern
src/logging/      → Pino/ECS logger and correlation ID store
src/mappers/      → Payload to domain shape mapping
src/utils/        → ECS log builders and payload helpers
src/errors/       → Domain error types
src/constants/    → Shared enums and literals
```

**Rules:**
- API handlers call services, never repos directly
- Services coordinate transactions and call multiple repos
- Repos accept a `session` parameter for transaction support

### Why Transactional Outbox?

Writing metadata and publishing to SNS in the same operation risks data loss if SNS is unavailable. The outbox pattern ensures that if data is persisted, the corresponding message will eventually be published.

MongoDB replica sets are required because the metadata insert and outbox entry creation must happen in a single atomic transaction.

Delivery is retried, but not forever. An entry that exhausts `OUTBOX_MAX_ATTEMPTS` is moved to `PERMANENT_FAILURE`, which emits a failure audit event and an `outbox_terminal_failure` log line rather than blocking the queue behind it.

### Outbox configuration

| Variable | Default | Description |
|---|---|---|
| `OUTBOX_MAX_ATTEMPTS` | `3` | Delivery attempts before an entry becomes `PERMANENT_FAILURE` |
| `OUTBOX_CLAIM_LEASE_MS` | `300000` | How long a worker's claim on an entry stays valid before another worker may reclaim it |
| `OUTBOX_FAILURE_GRACE_PERIOD_MS` | `30000` | Time after a claim runs out during which the worker can still record its send result. Once it has passed, an entry stuck on its last attempt is marked `PERMANENT_FAILURE` |
| `MONGO_OUTBOX_QUERY_LIMIT` | `100` | Maximum entries claimed in a single polling run |
| `OUTBOX_DRAIN_TIMEOUT_MS` | `5000` | On shutdown, how long to wait for an in-flight polling run to finish before closing the MongoDB connection. `0` disables the wait. An abandoned run's claimed entries are retried once the claim expires |

Two further values are not settable by environment variable: the polling interval, 30 seconds (`messaging.outboxIntervalMs` in [`src/config/server.js`](src/config/server.js)), and the SNS publish batch size of 10 (`BATCH_SIZE` in [`src/constants/outbox.js`](src/constants/outbox.js)).


## Prerequisites

- Docker
- Docker Compose
- Node.js (v22 LTS)

No `.env` file is required for basic local development. All defaults are set in `compose.yaml`. See [`.env.example`](.env.example) for optional overrides (SonarQube token, auth configuration).


## Getting Started

> Custom CA certificates for outbound TLS connections, including MongoDB, are loaded from `TRUSTSTORE_` environment variables by the shared `@defra/hapi-secure-context` plugin.

1. Clone the repository:
   ```
   git clone https://github.com/DEFRA/fcp-sfd-object-processor.git
   cd fcp-sfd-object-processor
   ```

2. Start the service and all dependencies:
   ```
   docker compose up --build
   ```

3. Verify the service is healthy:
   ```
   curl http://localhost:3004/health
   ```

4. Try a sample callback request (see [Using the service](#using-the-service) below).

5. View the API documentation at [http://localhost:3004/documentation](http://localhost:3004/documentation).

> **Tip:** For full-stack local development with all SFD services, use the [fcp-sfd-core](https://github.com/DEFRA/fcp-sfd-core) repository instead.

## Running the application

We recommend using the [fcp-sfd-core](https://github.com/DEFRA/fcp-sfd-core) repository for local development. You can however run this service independently by following the instructions below using either Docker Compose or the provided [npm scripts](./package.json). Alternatively, for VS Code users, a set of [VS Code tasks](.vscode/tasks.json) are available to use and can be access via the command palette:

- `Ctrl` + `shift` + `P` on Windows or `Cmd` + `shift` + `P` on Mac.
- Select `Tasks: Run Task`.
- Choose from the available tasks listed.

### Build container image

Container images are built using Docker Compose.

```
docker compose build
```

Alternatively, an npm script is available:

```
npm run docker:build
```

### Start

Use Docker Compose to start running the service locally.

```
docker compose up
```

Alternatively, an npm script is available:

```
npm run docker:dev
```

### Debugging

Start the service with the Node.js inspector published on `127.0.0.1:9242` (localhost only, the inspector has no authentication):

```
npm run docker:debug
```

Attach your IDE debugger to `localhost:9242` for Docker debugging, or `localhost:9229` when running `npm run start:debug` directly on the host. For VS Code, the Docker debug task is preconfigured in `.vscode/tasks.json`.

For break-on-start debugging (pauses execution until a debugger attaches):

```
npm run start:debug
```

Never bind the inspector to `0.0.0.0` on the host. The `:docker` scripts are for containers only, where the port is published on localhost.

### Documentation

The service uses `hapi-swagger` to auto generate OpenAPI spec available on the [`/documentation`](http://localhost:3004/documentation) endpoint when running the service locally.

A static OpenAPI specification can be found in the `docs/openapi` folder.

To update the static OpenAPI specification file in the `docs` folder please use the npm script `generateOpenApiSpec` when the server is running locally:

```
npm run generateOpenApiSpec
```

This can be used to generate up-to-date information in a OpenAPI specification file which can be pushed to Github and shared with stakeholders.

## Authentication

This service uses **Microsoft Entra ID (Azure AD) JWT authentication** in deployed environments.

- Authentication is **disabled by default** in local development (`AUTH_ENTRA_ENABLED=false` and `AUTH_COGNITO_ENABLED=false` in `compose.yaml`)
- In deployed environments, all routes require a valid JWT unless explicitly opted out with `auth: false`
- Currently unauthenticated routes: `/health` and `/api/v1/callback` (CDP Uploader cannot provide auth tokens)
- A valid token from a recognized caller that is not on the configured allowlist receives `403 Forbidden`; missing, expired, or unrecognized tokens receive `401 Unauthorized`

To enable authentication locally, set `AUTH_ENTRA_ENABLED=true` or `AUTH_COGNITO_ENABLED=true` and configure relevant Auth values in your `.env` file (see [`.env.example`](.env.example) for the format).

Both providers may be enabled at once. All enabled providers are registered under a **single** Hapi strategy (`bearer`), and the provider that validates a token is selected from the token's own `iss` claim. Hapi's multi-strategy fallback is deliberately not used: it only advances past a strategy that reports credentials as *missing*, never past a substantive rejection such as an issuer mismatch, so it never provided the failover between providers that it appeared to.

If authentication is enabled but no provider can be configured, for example `AUTH_ENTRA_ENABLED=true` with an empty `AUTH_ENTRA_TENANTS` and Cognito disabled, no default strategy is registered and **every route serves unauthenticated requests**. The plugin logs this at `error` level with `event.type` of `auth_configuration_failure`. Switching both providers off is a supported local-development state and is logged at `warn` with `event.type` of `auth_disabled`.

Configuration details are in [`src/config/auth.js`](src/config/auth.js) and the auth plugin is at [`src/plugins/auth/index.js`](src/plugins/auth/index.js).

## Using the service

Once the service is running locally, the REST API can be used to interact with the CDP uploader and also retrieve information regarding blobs, metadata and specific SBIs. Below is a series of cURL commands that will enable these interactions.

For any developers who prefer to use a GUI such as Postman, there is a [Postman collection available to use](https://github.com/DEFRA/fcp-sfd-core/blob/main/resources/postman/fcp-sfd-object-processor.postman_collection.json).

As mentioned, all API interactions available (including the possible responses) are described in detail via the `/documentation` endpoint.

### Uploading a file

View the openapi spec for example commands and full API documentation.

The steps to upload a file are as follows:
1. POST to `uploader/initiate`. The payload accepts only `redirect` and `metadata` — the S3 bucket, S3 path, callback URL, permitted MIME types and maximum file size are all server-side configuration and are rejected if sent by the client.
2. POST the file direct to cdp-uploader at the returned `uploadUrl`.
3. GET `/uploader/status/{uploadId}` to check the upload outcome. The endpoint combines CDP scan state with local callback, validation and outbox delivery state, then returns `pending`, `success` or `failure`.

CDP Uploader calls `POST /api/v1/callback` in the background once scanning completes. That is what persists the metadata and queues the outbox entries, so a file is not retrievable through the endpoints below until the callback has landed.

### Correlating one upload end to end

A single `journeyId` is minted when an upload is initiated. It is persisted on the session record and added to the `metadata` object sent to CDP Uploader, which echoes that object back verbatim on the callback. This is the only way a value survives the round trip. The platform's own `x-cdp-request-id` cannot do the job, because it identifies one HTTP request and the callback arrives as a separate request from CDP Uploader, so its trace id bears no relation to the initiate that preceded it. The callback body carries no `uploadId` either, so there is nothing else to join on.

On the callback the id is split back out of `metadata`, verified against the session, and used as the `messaging.correlationId` on the persisted document. From there it already flows to the outbox entry and to `data.correlationId` on the CloudEvent delivered to the CRM, so one value covers the whole journey. It is also placed in the correlation store for the lifetime of both the initiate and callback requests, which is what puts it on every log line as `transaction.id`.

The correlation store's scope is entered once, in an `onRequest` extension (`src/api/common/helpers/correlation-scope.js`), registered ahead of the request logger. The route handlers only set the value once it is known; they no longer open their own scope around the handler body. This is why the `[response]` line the request logger writes after the handler has returned still carries `transaction.id` — a scope opened only around the handler would have already closed by then. Do not reintroduce a handler-local scope: it would put the id back on the handler's own log lines but silently drop it from the response line.

If the id is missing, malformed or does not match a session, the callback logs `callback_journey_id_unresolved`, increments a counter of the same name and falls back to a generated id. The upload still succeeds: the callback is the only delivery of a file's metadata, so it is never failed over a correlation problem.

The persistence path itself is stricter than the callback boundary. `formatInboundMetadata` and `persistValidationFailureStatus` require a v4 UUID and throw without one, because by that point the id has either been resolved or been generated, so an absent one is a defect in this service rather than a caller error. A document or status record carrying no usable id is unreachable by correlation and is rejected by the CRM when the CloudEvent is published, so it is better not written.

The `journeyId` is an internal correlation identifier. It is not returned to the client, and it is stripped from both the persisted document and the `/uploader/status/{uploadId}` response.

### Retrieve metadata

Metadata relating to a given SBI (Single Business Identifier) can be retrieved by providing the SBI in question. In this case, from the previous examples this would be `105000000`.

GET `/api/v1/metadata/sbi/{sbi}`

Results are paginated and returned newest first. Each response holds at most one page of records, so a caller that needs every record for an SBI must follow the cursor until `page.hasMore` is `false`.

| Query parameter | Required | Description |
|---|---|---|
| `pageSize` | No | Number of records to return. A whole number from 1 to `MONGO_METADATA_SBI_MAX_PAGE_SIZE` (default 200). Defaults to `MONGO_METADATA_SBI_PAGE_SIZE` (default 100). A value above the maximum is rejected with a 400 rather than reduced. |
| `after` | No | The `page.nextCursor` value from the previous response. Returns the records older than it. Must be a 24 character hexadecimal string, otherwise the request is rejected with a 400. |

Any other query parameter is rejected with a 400.

```jsonc
{
  "data": [ /* metadata records, newest first, at most pageSize entries */ ],
  "page": {
    "pageSize": 100,                          // page size applied to this request
    "count": 100,                             // number of records in data
    "hasMore": true,                          // whether older records remain
    "nextCursor": "66f9c1e2a3b4c5d6e7f80912"  // pass as ?after= for the next page; null when hasMore is false
  }
}
```

To read every record, request the first page, then repeat the request with `?after=<page.nextCursor>` until `page.hasMore` is `false`:

```text
GET /api/v1/metadata/sbi/105000000?pageSize=100
GET /api/v1/metadata/sbi/105000000?pageSize=100&after=66f9c1e2a3b4c5d6e7f80912
```

Records written while a caller follows the cursor do not shift the pages, so no record that existed when the first page was read is repeated or skipped. An SBI with no records returns a 404. A cursor that reaches past the oldest record returns a 200 with an empty `data` array and `hasMore` set to `false`.

If a stored record fails the response schema, the endpoint returns a 500 and logs `event.type` of `response_validation_failure` with the failing field paths in `event.reason`. The log line carries no value from the record.

### Accessing uploaded files

Using the `/blob/{fileId}` endpoint will generate a short lived presigned url that will enable the file to be viewed/downloaded.

Note: The `fileId` is returned from the `uploader/status/{uploadId}` endpoint or the `/metadata/sbi/{sbi}` endpoint.

## Audit events

This service publishes audit events to the shared `fcp-audit` SNS topic via `@defra/fcp-audit-publisher`, alongside the document upload events it publishes for CRM.

| Emitted from | Entity / action | Outcome |
|---|---|---|
| Any authenticated route rejected with `401` (other than `GET /api/v1/blob/{fileId}`) | `request` / `failed` | failure, carries a `security` block (`pmccode: AUTH`, `priority: 1`) |
| `GET /api/v1/blob/{fileId}` rejected with `401` | `document` / `failed` | failure, carries a `security` block (`pmccode: AUTH`, `priority: 1`) |
| Any authenticated route rejected with `403` for insufficient scope (other than `GET /api/v1/blob/{fileId}`) | `request` / `failed` | failure, carries `user` (caller ID, maximum 50 characters) and an interim `security` block (`pmccode: AUTH`, `priority: 5`) |
| `GET /api/v1/blob/{fileId}` rejected with `403` for insufficient scope | `document` / `failed` | failure, carries `user` (caller ID, maximum 50 characters) and the same interim security block |
| `POST /api/v1/callback` | `document` / `created` | success, one per persisted file |
| `POST /api/v1/callback` validation or persist failure | `document` / `failed` | failure |
| `GET /api/v1/blob/{fileId}` | `document` / `read` | success |
| `GET /api/v1/metadata/sbi/{sbi}` | `document` / `read` | success, one per request, listing the file ID of every document in the returned page as an entity, with `details` carrying `count` and `pageSize`. A read that returns no documents (an empty page with `200`, or `404` for an SBI with no documents) is audited as one entity with no `entityid` and `details.count` of `0` |
| Outbox entry reaching `PERMANENT_FAILURE` | `document` / `failed` | failure |

For every `document` entity, `entityid` is the file's UUID (`payload.file.fileId`), not the MongoDB `ObjectId`, so a document can be correlated across its whole lifecycle from a single id. There are two stated exceptions. The first is an auth failure event on routes other than `GET /api/v1/blob/{fileId}`: no document has been identified at the point a request is rejected, so the event uses `entity: 'request'` with `entityid` set to the correlation id instead of a document id. On `GET /api/v1/blob/{fileId}` the file UUID is already in the path, so that route keeps `entity: 'document'` even on auth failure. A `401` event remains unchanged; a `403` for insufficient scope identifies the caller in `user` (Cognito client ID or Entra `sub`, truncated to 50 characters) and uses interim `pmccode: AUTH` and `priority: 5` values pending SOC agreement. See [`src/plugins/auth/index.js`](src/plugins/auth/index.js). The second is a read on `GET /api/v1/metadata/sbi/{sbi}` that returns no documents: there is no file to name, so its single `document` entity omits `entityid`, which the audit schema permits when the id is not known. See [`src/api/v1/metadata/index.js`](src/api/v1/metadata/index.js).

See [Audit event accounts](docs/audit-events.md#accounts) for account attribution, CRN validation, and the SBI-only metadata read decision.

`sendAuditEvent` catches and logs every publish failure and never rejects, so an audit transport failure can never turn a successful request into a 500 or abort an outbox polling run. Callers add a second guard as well: the callback route and the outbox fire their per document events through `Promise.allSettled`, and the auth plugin, `GET /api/v1/blob/{fileId}` and `GET /api/v1/metadata/sbi/{sbi}` attach a `catch` that logs a warning. The topic ARN is set with `AUDIT_TOPIC_ARN`. The `application` field is set with `AUDIT_APPLICATION`, defaulting to `Single Front Door`; it names the programme rather than the service so that audit events group across the estate, and it must match every other Single Front Door service. See [`src/messaging/outbound/audit/send-audit-event.js`](src/messaging/outbound/audit/send-audit-event.js).

## Local Infrastructure

The following services are started by `docker compose up`:

| Service | Purpose |
|---------|---------|
| `fcp-sfd-object-processor` | This service (port 3004) |
| `mongodb` | Primary datastore with replica set (`rs0`) — required for transactions |
| `floci` | Mocks AWS S3, SQS and SNS locally at `http://floci:4566` (host: `http://localhost:4566`) |
| `redis` | Used by CDP Uploader for session/state management |
| `cdp-uploader` | Upstream file scanning and upload service |

MongoDB connection string: `mongodb://mongodb:27017/?replicaSet=rs0`

## MongoDB indexes

MongoDB indexes are created automatically when the service starts in [`src/data/db.js`](src/data/db.js) via `createIndexes()`. The startup routine includes indexes for `status`, `uploadMetadata`, `sessions`, and `outbox` collections.

Current key indexes include:

- `uploadMetadata`
   - Unique `{"file.fileId": 1}` (`metadata_fileId_idx`)
   - `{"metadata.sbi": 1}` (`metadata_sbi_idx`)
   - `{"metadata.sbi": 1, "_id": -1}` (`metadata_sbi_id_idx`), which serves the SBI match and the newest first sort in a single index range scan
- `outbox`
   - `{"status": 1, "createdAt": 1}` (`outbox_status_createdAt_idx`)
   - `{"status": 1, "claimedUntil": 1}` (`outbox_status_claimedUntil_idx`)
   - `{"status": 1, "attempts": 1}` (`outbox_status_attempts_idx`)
   - `{"payload.file.fileId": 1}` (`outbox_payload_fileId_idx`)
   - TTL `{"lastAttemptedAt": 1}` (`outbox_sent_ttl_idx`), partial on `status: "SENT"`, expiring after `messaging.outboxSentTtlSeconds` (`OUTBOX_SENT_TTL_SECONDS`, default 604800s / 7 days)

The service uses MongoDB `createIndexes`, which is idempotent and safe to run repeatedly across restarts and deployments. If `OUTBOX_SENT_TTL_SECONDS` changes, the service detects the mismatch on startup and updates `outbox_sent_ttl_idx` in place via `collMod`. If the index's key or partial filter ever changes instead, the service drops and recreates the index automatically, so no manual index maintenance is required.

The service waits for `createIndexes()` to finish before it completes startup. The MongoDB `createIndexes` command returns only when each build is complete, and if index creation fails the service closes its MongoDB connection and does not start. Adding an index to a large collection therefore delays the first startup after deployment, and a slow build can outlast the ECS health check grace period so that the task is replaced and the build restarts. Before deploying a change that adds an index, check the document count of the affected collection in each environment. Where the build would take more than a few seconds, create the index by hand through the CDP terminal first, with the same key and name as in `createIndexes()`. The startup call then finds the index already present and returns at once.

### Query limits

| Variable | Default | Description |
|---|---|---|
| `MONGO_METADATA_SBI_PAGE_SIZE` | `100` | Records returned per page by `GET /api/v1/metadata/sbi/{sbi}` when the caller does not supply a page size |
| `MONGO_METADATA_SBI_MAX_PAGE_SIZE` | `200` | Largest page size a caller may request from `GET /api/v1/metadata/sbi/{sbi}` |
| `MONGO_STATUS_QUERY_LIMIT` | `100` | Maximum status records read for a single correlation id |

### Test collections

Most integration tests use dedicated test collection names and rely on the same startup index creation path. Where a test creates an isolated collection after startup (for example callback idempotency tests), create any required indexes explicitly in the test setup before assertions. [`test/integration/narrow/api/metadata-many-documents.test.js`](test/integration/narrow/api/metadata-many-documents.test.js) does this for the `uploadMetadata` indexes, then uses `explain('executionStats')` to confirm that the paged SBI query is served by an index scan on `metadata_sbi_id_idx` with no in-memory sort.

## Logging

This service uses [Pino](https://getpino.io/) with [Elastic Common Schema (ECS)](https://www.elastic.co/guide/en/ecs/current/index.html) formatting. Structured log fields must use the nested fields allowed by CDP's streamlined ECS schema, such as `event.*`, `error.*`, and `cdp-uploader.*`. Unsupported or incorrectly flattened fields are not visible on the platform.

### Approved `event.*` fields

| Field | Type | Purpose |
|---|---|---|
| `event.type` | text | Specific event name (e.g. `status_check`) |
| `event.action` | text | Action taken — use for HTTP method or operation |
| `event.category` | keyword | ECS event category, such as `api`, `authentication` or `network` |
| `event.reference` | text | Reference ID tied to the event — use for `uploadId` or similar |
| `event.reason` | text | Reason/explanation — use for `clientId`, `uploadStatus`, or error cause |
| `event.outcome` | text | Outcome: `success`, `failure`, or `unknown` |
| `event.kind` | keyword | High-level ECS event kind; omit when no applicable ECS value exists |
| `event.duration` | long | Round-trip time in **nanoseconds** (`ms × 1,000,000`) |
| `event.severity` | long | Custom severity level (0–10) |
| `http.response.status_code` | long | HTTP response status code |
| `url.path` | wildcard | Request path |

## HTTP Retry

Outbound HTTP calls (to CDP Uploader) use [`@fetchkit/ffetch`](https://github.com/fetch-kit/ffetch) with configurable retry and exponential backoff.

### Error classification

| Category | Triggers | Behaviour |
|---|---|---|
| `retryable` | 5xx responses, 429 Too Many Requests, network errors (`ECONNREFUSED`, `ETIMEDOUT`, etc.), timeout | Retried up to `HTTP_RETRY_MAX_ATTEMPTS` |
| `nonRetryable` | 4xx responses (excluding 429), user abort | Not retried — fails immediately |
| `unknown` | Unrecognised/unexpected errors | Retried up to `RETRY_UNKNOWN_MAX_ATTEMPTS` (conservative budget) |

### Retry metadata

The HTTP client preserves existing success response contracts. For terminal thrown errors (for example, timeout/network failures), the error is enriched with:

- `error.retryMetadata.attempts`
- `error.retryMetadata.category` (`retryable`, `non-retryable`, `unknown`)
- `error.retryMetadata.terminalReason`

Retry decisions, terminal failures, and retry recovery are logged from the HTTP client layer using ECS-style `event.*` fields.

### Configuration

| Variable | Default | Description |
|---|---|---|
| `HTTP_RETRY_MAX_ATTEMPTS` | `3` | Total attempts (including first) for retryable errors |
| `HTTP_RETRY_BASE_DELAY_MS` | `500` | Initial backoff delay in milliseconds |
| `HTTP_RETRY_BACKOFF_MULTIPLIER` | `1.5` | Multiplier applied each retry (500 → 750 → 1125 ms) |
| `HTTP_RETRY_JITTER_PERCENTAGE` | `15` | ±% random jitter added to each delay to avoid thundering herd |
| `HTTP_RETRY_MAX_DELAY_MS` | `15000` | Hard cap on any single retry delay |
| `RETRY_UNKNOWN_MAX_ATTEMPTS` | `2` | Total attempts for unknown errors (1 retry) |
| `RETRY_UNKNOWN_MAX_DELAY_MS` | `10000` | Hard cap on unknown-error retry delays |

Request timeout per attempt is controlled by `CDP_UPLOADER_TIMEOUT_MS` (default `30000` ms).

See [`src/config/retry.js`](src/config/retry.js) and [`src/http/client.js`](src/http/client.js) for implementation details.
| `event.created` | date | Time the event was created |

### Approved `error.*` fields

When logging error context, nest fields under `error` alongside the `event` object:

| Field | Type | Purpose |
|---|---|---|
| `error.code` | keyword | HTTP status or system error code (e.g. `422`, `ECONNREFUSED`) |
| `error.message` | text | Human-readable error message |
| `error.stack_trace` | keyword | Full stack trace |
| `error.type` | keyword | Error class name (e.g. `ValidationError`, `TypeError`, `Error`) |

### Callback validation failure logs

When a request to `POST /api/v1/callback` fails Joi payload validation, the service logs a `callback_validation_failure` event before persisting the validation failure. File IDs use CDP's supported `cdp-uploader/fileIds` field; they must not be added to the `event` object.

An ingested log has the following relevant fields (the logging framework and CDP ingestion pipeline add further standard fields):

```json
{
  "cdp-uploader": {
    "fileIds": ["aaaaaaaa-bbbb-4ccc-dddd-eeeeeeeeeeee"]
  },
  "event": {
    "type": "callback_validation_failure",
    "action": "post",
    "category": "/api/v1/callback",
    "outcome": "failure",
    "reference": "TEST-FLS1-121"
  },
  "error": {
    "code": null,
    "message": "Validation failed",
    "stack_trace": "ValidationError: ...",
    "type": "ValidationError"
  }
}
```

The following request deliberately omits the required `uploadStatus` property. It retains otherwise recognisable metadata and a file ID so that the structured log fields can be checked:

```bash
curl --include --request POST 'http://localhost:3004/api/v1/callback' \
  --header 'content-type: application/json' \
  --data '{
    "metadata": {
      "sbi": 105000000,
      "uosr": "TEST-FLS1-121"
    },
    "form": {
      "supporting-document": {
        "fileId": "aaaaaaaa-bbbb-4ccc-dddd-eeeeeeeeeeee"
      }
    },
    "numberOfRejectedFiles": 0
  }'
```

The validation failure is intentionally persisted and the endpoint continues to return `201 Created`:

```json
{
  "message": "Validation failure persisted"
}
```

After deploying to CDP, select the service's `cdp-logs*` index in OpenSearch Discover and search for:

```text
event.type: "callback_validation_failure"
```

Confirm that `cdp-uploader.fileIds` is present, `event.fileIds` is absent, and the entry has not been routed to `broken_logs*`. See the [CDP logging documentation](https://portal.cdp-int.defra.cloud/documentation/how-to/logging.md#logging) for the enforced field schema and ingestion behaviour.

### Log builder utilities

Reusable structured log builders live in [`src/utils/`](src/utils/) and must use only fields approved by CDP's streamlined ECS schema. Examples of the pattern:

- [`build-uploader-status-log.js`](src/utils/build-uploader-status-log.js) — `event.*` fields for outbound CDP Uploader requests
- [`build-callback-validation-failure-log.js`](src/utils/build-callback-validation-failure-log.js) — combined `event.*` + `error.*` for callback validation failures
- [`build-auth-failure-log.js`](src/utils/build-auth-failure-log.js) — authentication failure context

> **Rule:** Any new log builder must follow this pattern. Use correctly nested CDP fields rather than flattened keys — incorrectly structured fields are not visible on the platform.

## HTTP Retry

Outbound HTTP calls (to CDP Uploader) use [`@fetchkit/ffetch`](https://github.com/fetch-kit/ffetch) with configurable retry and exponential backoff.

### Error classification

| Category | Triggers | Behaviour |
|---|---|---|
| `retryable` | 5xx responses, 429 Too Many Requests, network errors (`ECONNREFUSED`, `ETIMEDOUT`, etc.), timeout | Retried up to `HTTP_RETRY_MAX_ATTEMPTS` |
| `nonRetryable` | 4xx responses (excluding 429), user abort | Not retried, fails immediately |
| `unknown` | Unrecognised/unexpected errors | Retried up to `RETRY_UNKNOWN_MAX_ATTEMPTS` (conservative budget) |

### Retry metadata

The HTTP client preserves existing success response contracts. For terminal thrown errors (for example, timeout/network failures), the error is enriched with:

- `error.retryMetadata.attempts`
- `error.retryMetadata.category` (`retryable`, `non-retryable`, `unknown`)
- `error.retryMetadata.terminalReason`

Retry decisions, terminal failures, and retry recovery are logged from the HTTP client layer using ECS-style `event.*` fields.

### Configuration

| Variable | Default | Description |
|---|---|---|
| `HTTP_RETRY_MAX_ATTEMPTS` | `3` | Total attempts (including first) for retryable errors |
| `HTTP_RETRY_BASE_DELAY_MS` | `500` | Initial backoff delay in milliseconds |
| `HTTP_RETRY_BACKOFF_MULTIPLIER` | `1.5` | Multiplier applied each retry (500 → 750 → 1125 ms) |
| `HTTP_RETRY_JITTER_PERCENTAGE` | `15` | ±% random jitter added to each delay to avoid thundering herd |
| `HTTP_RETRY_MAX_DELAY_MS` | `15000` | Hard cap on any single retry delay |
| `RETRY_UNKNOWN_MAX_ATTEMPTS` | `2` | Total attempts for unknown errors (1 retry) |
| `RETRY_UNKNOWN_MAX_DELAY_MS` | `10000` | Hard cap on unknown-error retry delays |

Request timeout per attempt is controlled by `CDP_UPLOADER_TIMEOUT_MS` (default `30000` ms).

This retry policy governs outbound HTTP only. Outbox delivery to SNS has its own attempt budget, described under [Outbox configuration](#outbox-configuration).

See [`src/config/retry.js`](src/config/retry.js) and [`src/http/client.js`](src/http/client.js) for implementation details.

## Tests

This project uses **[Vitest](https://vitest.dev/)** (not Jest). Use `vi.fn()` and `vi.mock()` for mocking.

### Test structure

The tests have been structured into sub-folders of `./test` as per the
[Microservice test approach and repository structure](https://eaflood.atlassian.net/wiki/spaces/FPS/pages/1845396477/Microservice+test+approach+and+repository+structure).

| Directory | Purpose |
|-----------|---------|
| `test/unit/` | Unit tests with mocked dependencies |
| `test/integration/narrow/` | Integration tests with real MongoDB |
| `test/mocks/` | Shared mock data (reuse these!) |

Test mocks and sample payloads used by unit and integration tests are documented in the [mocks README](test/mocks/README.md).

### Running tests

A convenience npm script is provided to run automated tests in a containerised
environment. This will rebuild images before running tests via Docker Compose,
using a combination of the `compose.yaml` and `compose.test.yaml` files.

```
npm run docker:test
```

Tests can also be started in watch mode to support Test Driven Development (TDD):

```
npm run docker:test:watch
```

As mentioned previously, Docker Compose can be used directly for starting tests:

```
docker compose -f compose.yaml -f compose.test.yaml run --rm "fcp-sfd-object-processor"
```

### Running a single test

To run a specific test file locally (requires local MongoDB with replica set):

```
npx vitest run test/unit/path/to/file.test.js
```

To run in watch mode for a single file:

```
npx vitest watch test/unit/path/to/file.test.js
```

> **Note:** `npm test` and `npx vitest run` require a local MongoDB instance with replica set support. Use `npm run docker:test` for a self-contained containerised test run.

## SonarQube Cloud scan

Run a local scan against [SonarCloud](https://sonarcloud.io/project/overview?id=DEFRA_fcp-sfd-object-processor) for the current git branch. See the [DEFRA SonarCloud guide](https://github.com/DEFRA/cdp-documentation/blob/main/how-to/sonarcloud.md) for organisation access and CI setup.

### Setup

1. Log in to [SonarQube Cloud](https://sonarcloud.io) with your DEFRA GitHub account
2. Go to **My Account → Security → Generate Tokens** and create a personal token
3. Add `SONAR_TOKEN=<your-token>` to your `.env` file
4. Ensure Docker is running

### Run

Generate test coverage first, then scan:

```bash
npm run docker:test
npm run sonar
```

The script uploads results for the current branch and prints:

- Quality gate pass/fail and failed conditions
- Open issues on new code (when the gate fails)
- **Accepted / false-positive issues without comment** — DEFRA quality gates require a justification comment on each suppressed issue; add comments in SonarCloud under the issue **Activity** tab

Exit code is `0` when the gate passes and all suppressed issues are commented, `1` otherwise.

## Pre-commit hook

A [Husky](https://typicode.github.io/husky/) pre-commit hook runs:

- [`sfd-id-check`](https://github.com/DEFRA/fcp-sfd-core/tree/main/scripts/check-synthetic-ids): blocks commits that add real-looking CRNs or SBIs. Pull requests run the same check.
- [`detect-secrets`](https://github.com/Yelp/detect-secrets): scans staged files for secrets against [`.secrets.baseline`](.secrets.baseline). If it isn't installed, the hook warns and skips it. Install it with `pip3 install detect-secrets`.
- `npm run lint:fix`: runs ESLint with neostandard and `--fix`.

Commit from the command line to see the full hook output.

Enable the hook once per clone:

```bash
npm install
npm run setup:husky
```

This replaces the previous `pre-commit` framework hooks. If you installed them, run `pre-commit uninstall` first.

Use synthetic identifiers only: CRNs from `9000000000` to `9999999999` and SBIs from `800000000` to `899999999`. If a flagged number isn't a CRN or SBI, such as a timestamp, add `sfd-id-check: allow` in a comment on the same line, or list it in `.sfd-id-check-allow`. See the [`sfd-id-check` README](https://github.com/DEFRA/fcp-sfd-core/tree/main/scripts/check-synthetic-ids) for details.

## Troubleshooting

| Issue | Solution |
|-------|----------|
| MongoDB fails to start / replica set errors | Run `docker compose down -v` to clear volumes, then `docker compose up` again. The replica set initialisation script in `compose/` needs a clean state. |
| Port 3004 already in use | Another service is using the port. Stop it or change the port in `compose.yaml`. |
| `pre-commit` hook blocks commit with detect-secrets false positive | Add the false positive to `.secrets.baseline` by running `detect-secrets scan --baseline .secrets.baseline`. |
| Tests pass in Docker but fail locally | Local tests require a MongoDB instance with replica set support. Use `npm run docker:test` for a fully containerised run. |
| Intermittent `Transaction numbers are only allowed on a replica set member or mongos`, or unexplained 500s in integration tests | Another SFD stack sharing the `fcp-sfd` network also aliases its database as `mongodb`, so DNS can resolve to the wrong instance. `npm run docker:test` runs on its own isolated network to avoid this; if you see it during `docker compose up`, stop the other service's stack. |
| `docker compose up` hangs | Check Docker Desktop is running and has sufficient resources allocated (recommend at least 4GB RAM). |

## Related Repositories

| Repository | Description |
|-----------|-------------|
| [fcp-sfd-core](https://github.com/DEFRA/fcp-sfd-core) | Full-stack local development orchestration for all SFD services |
| [cdp-uploader](https://github.com/DEFRA/cdp-uploader) | Upstream file scanning and upload service |
| [fcp-sfd-crm](https://github.com/DEFRA/fcp-sfd-crm) | Downstream consumer of `uk.gov.fcp.sfd.document.uploaded`, creates the Dataverse case |

## Licence

THIS INFORMATION IS LICENSED UNDER THE CONDITIONS OF THE OPEN GOVERNMENT LICENCE found at:

<http://www.nationalarchives.gov.uk/doc/open-government-licence/version/3>

The following attribution statement MUST be cited in your products and applications when using this information.

> Contains public sector information licensed under the Open Government license v3

### About the licence

The Open Government Licence (OGL) was developed by the Controller of His Majesty's Stationery Office (HMSO) to enable information providers in the public sector to license the use and re-use of their information under a common open licence.

It is designed to encourage use and re-use of information freely and flexibly, with only a few conditions.
