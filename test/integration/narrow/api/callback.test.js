import { constants as httpConstants } from 'node:http2'
import { Writable } from 'node:stream'
import { vi, describe, test, expect, beforeAll, afterAll, afterEach } from 'vitest'
import hapi from '@hapi/hapi'
import hapiPino from 'hapi-pino'

import { getDb, connectDb, closeDb } from '../../../../src/data/db.js'
import { config } from '../../../../src/config'
import { mockScanAndUploadResponse, mockScanAndUploadResponseSingleFile } from '../../../mocks/cdp-uploader.js'
import { baseMetadata, baseFileUpload2 } from '../../../mocks/base-data.js'
import { schemaConsts } from '../../../../src/constants/schemas.js'
import { assertValidAuditEvent } from '../../../helpers/validate-audit-payload.js'
import { correlationScope } from '../../../../src/api/common/helpers/correlation-scope.js'
import { loggerOptions } from '../../../../src/logging/logger-options.js'

let db

beforeAll(async () => {
  await connectDb()
  db = getDb()
})

afterAll(async () => {
  await closeDb()
})

const capturedAuditEvents = []

vi.mock('@defra/fcp-audit-publisher', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    publishAuditEvent: vi.fn().mockImplementation(async (event, config) => {
      // Simulate what @defra/fcp-audit-publisher does: add required fields
      const enrichedEvent = {
        datetime: new Date().toISOString(),
        version: config?.version || '1.0.0',
        application: config?.application,
        component: config?.component,
        environment: config?.environment,
        ip: config?.ip || '0.0.0.0',
        correlationid: event.correlationid || config?.generateCorrelationId ? crypto.randomUUID() : undefined,
        audit: event.audit
      }
      capturedAuditEvents.push(enrichedEvent)
    })
  }
})

let server
let createServer
let router
let originalMetadataCollection
let originalOutboxCollection
let originalStatusCollection
let metadataCollection
let outboxCollection
let statusCollection

beforeAll(async () => {
  // set a new collection for each integration test to avoid db clashes between tests
  // Ensure text/plain is in the allowed MIME types before file-upload-schema.js is first imported
  const currentMimeTypes = config.get('cdpUploaderMimeTypes')
  if (!currentMimeTypes.includes('text/plain')) {
    config.set('cdpUploaderMimeTypes', [...currentMimeTypes, 'text/plain'])
  }
  ; ({ createServer } = await import('../../../../src/api'))
  ; ({ router } = await import('../../../../src/api/router.js'))
  vi.restoreAllMocks()
  originalMetadataCollection = config.get('mongo.collections.uploadMetadata')
  originalOutboxCollection = config.get('mongo.collections.outbox')
  originalStatusCollection = config.get('mongo.collections.status')

  config.set('mongo.collections.uploadMetadata', 'callback-test-collection')
  config.set('mongo.collections.outbox', 'callback-test-outbox-collection')
  config.set('mongo.collections.status', 'callback-test-status-collection')

  metadataCollection = config.get('mongo.collections.uploadMetadata')
  outboxCollection = config.get('mongo.collections.outbox')
  statusCollection = config.get('mongo.collections.status')

  await db.collection(metadataCollection).deleteMany({})
  await db.collection(outboxCollection).deleteMany({})
  await db.collection(statusCollection).deleteMany({})
})

afterEach(async () => {
  // Clean up data after each test to prevent memory accumulation
  vi.restoreAllMocks()
  await db.collection(metadataCollection).deleteMany({})
  await db.collection(outboxCollection).deleteMany({})
  await db.collection(statusCollection).deleteMany({})
})

afterAll(async () => {
  // test cleanup
  vi.restoreAllMocks()
  await db.collection(metadataCollection).deleteMany({})
  await db.collection(outboxCollection).deleteMany({})
  await db.collection(statusCollection).deleteMany({})

  // Stop server to prevent memory leaks
  if (server && typeof server.stop === 'function') {
    await server.stop()
  }

  config.set('mongo.collections.uploadMetadata', originalMetadataCollection)
  config.set('mongo.collections.outbox', originalOutboxCollection)
  config.set('mongo.collections.status', originalStatusCollection)
})

describe('POST to the /api/v1/callback route', async () => {
  beforeAll(async () => {
    server = await createServer()
    await server.initialize()
  })

  afterAll(async () => {
    if (server && typeof server.stop === 'function') {
      await server.stop()
    }
  })

  describe('with a valid payload', async () => {
    test('should save a document into the collection', async () => {
      const beforeMetadataCount = await db.collection(metadataCollection).countDocuments()
      const beforeOutboxCount = await db.collection(outboxCollection).countDocuments()
      const beforeStatusCount = await db.collection(statusCollection).countDocuments()

      const response = await server.inject({
        method: 'POST',
        url: '/api/v1/callback',
        payload: mockScanAndUploadResponse
      })

      const afterMetadataCount = await db.collection(metadataCollection).countDocuments()
      const afterOutboxCount = await db.collection(outboxCollection).countDocuments()
      const afterStatusCount = await db.collection(statusCollection).countDocuments()

      const statusRecords = await db.collection(statusCollection)
        .find({ sbi: mockScanAndUploadResponse.metadata.sbi, validated: true })
        .sort({ timestamp: -1 })
        .limit(2)
        .toArray()

      expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)

      expect(afterMetadataCount - beforeMetadataCount).toBe(2)
      expect(afterOutboxCount - beforeOutboxCount).toBe(2)
      expect(afterStatusCount - beforeStatusCount).toBe(2)

      expect(statusRecords).toBeDefined()
      expect(statusRecords).toHaveLength(2)
      statusRecords.forEach((status) => {
        expect(status.validated).toBe(true)
        expect(status.errors).toBeNull()
        expect(status.timestamp).toBeInstanceOf(Date)
      })
    })

    test('should persist case-variant macroenabled MIME types as a validated file', async () => {
      const sourceFile = mockScanAndUploadResponseSingleFile.form['single-file']
      const contentType = 'APPLICATION/VND.MS-EXCEL.SHEET.MACROENABLED.12'
      const detectedContentType = 'APPLICATION/VND.MS-EXCEL.SHEET.MACROENABLED.12'
      const payload = {
        ...mockScanAndUploadResponseSingleFile,
        form: {
          'macroenabled-file': {
            ...sourceFile,
            contentType,
            detectedContentType
          }
        }
      }

      const response = await server.inject({
        method: 'POST',
        url: '/api/v1/callback',
        payload
      })

      const persistedMetadata = await db.collection(metadataCollection)
        .findOne({ 'file.fileId': sourceFile.fileId })
      const validatedStatus = await db.collection(statusCollection)
        .findOne({ fileId: sourceFile.fileId, validated: true })
      const validationFailureStatus = await db.collection(statusCollection)
        .findOne({ fileId: sourceFile.fileId, validated: false })
      const outboxEntry = await db.collection(outboxCollection)
        .findOne({ 'payload.file.fileId': sourceFile.fileId })

      expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)
      expect(response.result.message).toBe('Metadata created')
      expect(persistedMetadata.raw.contentType).toBe(contentType)
      expect(persistedMetadata.raw.detectedContentType).toBe(detectedContentType)
      expect(persistedMetadata.file.contentType).toBe(contentType)
      expect(validatedStatus).not.toBeNull()
      expect(validationFailureStatus).toBeNull()
      expect(outboxEntry).not.toBeNull()
    })

    test('should save case-variant Excel macroenabled detectedContentType instead of a validation failure', async () => {
      const sourceFile = mockScanAndUploadResponseSingleFile.form['single-file']
      const detectedContentType = 'APPLICATION/VND.MS-EXCEL.SHEET.MACROENABLED.12'
      const payload = {
        ...mockScanAndUploadResponseSingleFile,
        form: {
          'excel-file': {
            ...sourceFile,
            detectedContentType
          }
        }
      }

      const response = await server.inject({
        method: 'POST',
        url: '/api/v1/callback',
        payload
      })

      const persistedMetadata = await db.collection(metadataCollection)
        .findOne({ 'file.fileId': sourceFile.fileId })
      const validatedStatus = await db.collection(statusCollection)
        .findOne({ fileId: sourceFile.fileId, validated: true })
      const validationFailureStatus = await db.collection(statusCollection)
        .findOne({ fileId: sourceFile.fileId, validated: false })

      expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)
      expect(persistedMetadata).not.toBeNull()
      expect(persistedMetadata.raw.detectedContentType).toBe(detectedContentType)
      expect(validatedStatus).not.toBeNull()
      expect(validationFailureStatus).toBeNull()
    })

    test('should save a plain text file with no detectedContentType (CDP Uploader cannot detect MIME type from magic bytes for text/plain)', async () => {
      const payload = {
        ...mockScanAndUploadResponse,
        form: {
          'text-file': {
            fileId: '9fcaabe5-77ec-44db-8356-3a6e8dc51b13',
            filename: 'notes.txt',
            contentType: 'text/plain',
            fileStatus: 'complete',
            contentLength: 42,
            checksumSha256: 'bng5jOVC6TxEgwTUlX4DikFtDEYEc8vQTsOP0ZAv21c=', // pragma: allowlist secret
            // detectedContentType intentionally omitted, matching the real CDP Uploader callback
            s3Key: 'uploads/9fcaabe5-77ec-44db-8356-3a6e8dc51b13/notes.txt',
            s3Bucket: 'cdp-example-node-frontend'
          }
        },
        numberOfRejectedFiles: 0
      }

      const beforeMetadataCount = await db.collection(metadataCollection).countDocuments()
      const beforeOutboxCount = await db.collection(outboxCollection).countDocuments()

      const response = await server.inject({
        method: 'POST',
        url: '/api/v1/callback',
        payload
      })

      const afterMetadataCount = await db.collection(metadataCollection).countDocuments()
      const afterOutboxCount = await db.collection(outboxCollection).countDocuments()

      expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)
      expect(afterMetadataCount - beforeMetadataCount).toBe(1)
      expect(afterOutboxCount - beforeOutboxCount).toBe(1)

      const statusRecords = await db.collection(statusCollection)
        .find({ sbi: payload.metadata.sbi, validated: true })
        .sort({ timestamp: -1 })
        .limit(1)
        .toArray()

      expect(statusRecords).toHaveLength(1)
      expect(statusRecords[0].validated).toBe(true)
      expect(statusRecords[0].errors).toBeNull()
    })
  })

  describe('fileStatus variants (rejected/pending)', async () => {
    test('should persist validation-failure status for rejected file (no metadata)', async () => {
      const payload = JSON.parse(JSON.stringify(mockScanAndUploadResponseSingleFile))
      // Replace the file upload object with a minimal rejected file (no s3/checksum)
      const minimalRejected = {
        fileId: '550e8400-e29b-41d4-a716-446655440001',
        filename: 'infected.pdf',
        contentType: 'application/pdf',
        fileStatus: 'rejected',
        hasError: true,
        errorMessage: 'File contains virus: Trojan.Generic'
      }
      payload.form = { 'rejected-file': minimalRejected }
      payload.metadata = { ...payload.metadata, submissionId: `rejected-${Date.now()}` }

      const beforeMetadataCount = await db.collection(metadataCollection).countDocuments()
      const beforeOutboxCount = await db.collection(outboxCollection).countDocuments()
      const beforeStatusCount = await db.collection(statusCollection).countDocuments()

      const response = await server.inject({ method: 'POST', url: '/api/v1/callback', payload })

      const afterMetadataCount = await db.collection(metadataCollection).countDocuments()
      const afterOutboxCount = await db.collection(outboxCollection).countDocuments()
      const afterStatusCount = await db.collection(statusCollection).countDocuments()

      expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)
      expect(afterMetadataCount - beforeMetadataCount).toBe(0) // Rejected files should NOT create metadata entries
      expect(afterOutboxCount - beforeOutboxCount).toBe(0) // Rejected files should NOT create outbox entries
      expect(afterStatusCount - beforeStatusCount).toBe(1) // Should create status record for validation failure

      // Verify no metadata was persisted
      const persisted = await db.collection(metadataCollection).findOne({ 'metadata.submissionId': payload.metadata.submissionId })
      expect(persisted).toBeNull()

      // Verify status record shows validation failure
      const statusRecord = await db.collection(statusCollection).findOne({ fileId: minimalRejected.fileId })
      expect(statusRecord).toBeDefined()
      expect(statusRecord.validated).toBe(false)
      expect(statusRecord.errors).toBeInstanceOf(Array)
    })

    test('should persist validation-failure status for rejected file with errorCode/errorParams (no metadata)', async () => {
      const payload = JSON.parse(JSON.stringify(mockScanAndUploadResponseSingleFile))
      const rejectedWithErrorCode = {
        fileId: '550e8400-e29b-41d4-a716-446655440003',
        filename: 'large-file.pdf',
        contentType: 'application/pdf',
        fileStatus: 'rejected',
        hasError: true,
        errorMessage: 'The selected file must be smaller than 10 MB',
        errorCode: 'FILE_TOO_LARGE',
        errorParams: { maxFileSize: 10000000 }
      }
      payload.form = { 'rejected-file': rejectedWithErrorCode }
      payload.metadata = { ...payload.metadata, submissionId: `rejected-error-code-${Date.now()}` }

      const beforeMetadataCount = await db.collection(metadataCollection).countDocuments()
      const beforeOutboxCount = await db.collection(outboxCollection).countDocuments()
      const beforeStatusCount = await db.collection(statusCollection).countDocuments()

      const response = await server.inject({ method: 'POST', url: '/api/v1/callback', payload })

      const afterMetadataCount = await db.collection(metadataCollection).countDocuments()
      const afterOutboxCount = await db.collection(outboxCollection).countDocuments()
      const afterStatusCount = await db.collection(statusCollection).countDocuments()

      expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)
      expect(afterMetadataCount - beforeMetadataCount).toBe(0)
      expect(afterOutboxCount - beforeOutboxCount).toBe(0)
      expect(afterStatusCount - beforeStatusCount).toBe(1)

      const statusRecord = await db.collection(statusCollection).findOne({ fileId: rejectedWithErrorCode.fileId })
      expect(statusRecord).toBeDefined()
      expect(statusRecord.validated).toBe(false)
    })

    test('should return 201 for rejected file missing errorMessage', async () => {
      const payload = JSON.parse(JSON.stringify(mockScanAndUploadResponseSingleFile))
      const minimalRejectedMissingError = {
        fileId: '550e8400-e29b-41d4-a716-446655440002',
        filename: 'rejected-no-msg.pdf',
        contentType: 'application/pdf',
        fileStatus: 'rejected',
        hasError: true
      }
      payload.form = { 'rejected-file': minimalRejectedMissingError }
      payload.metadata = { ...payload.metadata, submissionId: `rejected-missing-msg-${Date.now()}` }

      const beforeMetadataCount = await db.collection(metadataCollection).countDocuments()
      const beforeOutboxCount = await db.collection(outboxCollection).countDocuments()

      const response = await server.inject({ method: 'POST', url: '/api/v1/callback', payload })

      const afterMetadataCount = await db.collection(metadataCollection).countDocuments()
      const afterOutboxCount = await db.collection(outboxCollection).countDocuments()

      expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)
      expect(afterMetadataCount - beforeMetadataCount).toBe(0)
      expect(afterOutboxCount - beforeOutboxCount).toBe(0)

      const fileId = Object.values(payload.form)[0].fileId
      const statusRecords = await db.collection(statusCollection).find({ fileId }).toArray()
      expect(statusRecords.length).toBeGreaterThanOrEqual(1)
      statusRecords.forEach(sr => {
        expect(sr.validated).toBe(false)
        expect(sr.errors).toBeInstanceOf(Array)
      })
    })

    test('should reject pending file status (persist validation-failure)', async () => {
      const payload = JSON.parse(JSON.stringify(mockScanAndUploadResponseSingleFile))
      const minimalPending = {
        fileId: '550e8400-e29b-41d4-a716-446655440010',
        filename: 'maybe.pdf',
        contentType: 'application/pdf',
        detectedContentType: 'application/pdf',
        fileStatus: 'pending'
      }
      payload.form = { 'pending-file': minimalPending }
      payload.metadata = { ...payload.metadata, submissionId: `pending-${Date.now()}` }

      const beforeMetadataCount = await db.collection(metadataCollection).countDocuments()
      const beforeOutboxCount = await db.collection(outboxCollection).countDocuments()

      const response = await server.inject({ method: 'POST', url: '/api/v1/callback', payload })

      const afterMetadataCount = await db.collection(metadataCollection).countDocuments()
      const afterOutboxCount = await db.collection(outboxCollection).countDocuments()

      expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED) // Handler returns 201 for validation failures
      expect(afterMetadataCount - beforeMetadataCount).toBe(0)
      expect(afterOutboxCount - beforeOutboxCount).toBe(0)

      const fileId = Object.values(payload.form)[0].fileId
      const statusRecords = await db.collection(statusCollection).find({ fileId }).toArray()
      expect(statusRecords.length).toBeGreaterThanOrEqual(1)
      statusRecords.forEach(sr => {
        expect(sr.validated).toBe(false)
        expect(sr.errors).toBeInstanceOf(Array)
      })
    })
  })

  test('should treat mixed status submission as validation failure', async () => {
    const payload = JSON.parse(JSON.stringify(mockScanAndUploadResponse))

    // Create multiple files with different statuses - handler will fail on first non-complete file
    payload.form = {
      'complete-file': {
        fileId: '550e8400-e29b-41d4-a716-446655440020',
        filename: 'valid.pdf',
        contentType: 'application/pdf',
        detectedContentType: 'application/pdf',
        fileStatus: 'complete',
        contentLength: 12345,
        checksumSha256: 'abc123==',
        s3Key: 'scanned/complete-file',
        s3Bucket: 'test-bucket'
      },
      'rejected-file': {
        fileId: '550e8400-e29b-41d4-a716-446655440021',
        filename: 'infected.pdf',
        contentType: 'application/pdf',
        fileStatus: 'rejected',
        hasError: true,
        errorMessage: 'Virus detected'
      }
    }
    payload.metadata = { ...payload.metadata, submissionId: `mixed-status-${Date.now()}` }

    const beforeMetadataCount = await db.collection(metadataCollection).countDocuments()
    const beforeOutboxCount = await db.collection(outboxCollection).countDocuments()
    const beforeStatusCount = await db.collection(statusCollection).countDocuments()

    const response = await server.inject({ method: 'POST', url: '/api/v1/callback', payload })

    const afterMetadataCount = await db.collection(metadataCollection).countDocuments()
    const afterOutboxCount = await db.collection(outboxCollection).countDocuments()
    const afterStatusCount = await db.collection(statusCollection).countDocuments()

    expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)
    expect(afterMetadataCount - beforeMetadataCount).toBe(0) // No metadata persisted due to validation failure
    expect(afterOutboxCount - beforeOutboxCount).toBe(0) // No outbox entries due to validation failure
    expect(afterStatusCount - beforeStatusCount).toBeGreaterThanOrEqual(1) // Status records for validation failure

    // Verify validation failure status records were created
    const statusRecords = await db.collection(statusCollection).find({
      $or: [
        { fileId: '550e8400-e29b-41d4-a716-446655440020' },
        { fileId: '550e8400-e29b-41d4-a716-446655440021' }
      ]
    }).toArray()
    expect(statusRecords.length).toBeGreaterThanOrEqual(1)
    statusRecords.forEach(sr => {
      expect(sr.validated).toBe(false)
      expect(sr.errors).toBeInstanceOf(Array)
    })
  })
})

describe('with an invalid payload', async () => {
  test('should return 201 for missing required fields', async () => {
    const beforeStatusCount = await db.collection(statusCollection).countDocuments()

    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/callback',
      payload: {}
    })

    const afterStatusCount = await db.collection(statusCollection).countDocuments()
    const statusRecord = await db.collection(statusCollection).findOne(
      { fileId: 'unknown', validated: false },
      { sort: { timestamp: -1 } }
    )

    expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)
    expect(response.result.message).toContain('Validation failure persisted')
    expect(afterStatusCount - beforeStatusCount).toBe(1)
    expect(statusRecord).toBeDefined()
    expect(statusRecord.validated).toBe(false)
    expect(statusRecord.errors).toBeInstanceOf(Array)
    expect(statusRecord.errors.length).toBeGreaterThan(0)
  })

  test.each([
    { name: 'null', payload: null },
    { name: 'array', payload: [] },
    { name: 'string', payload: 'plain-string-payload' }
  ])('should return 201 for non-object %s payload and persist failure status', async ({ payload }) => {
    const beforeMetadataCount = await db.collection(metadataCollection).countDocuments()
    const beforeOutboxCount = await db.collection(outboxCollection).countDocuments()
    const beforeStatusCount = await db.collection(statusCollection).countDocuments()

    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/callback',
      payload: JSON.stringify(payload),
      headers: {
        'content-type': 'application/json'
      }
    })

    const afterMetadataCount = await db.collection(metadataCollection).countDocuments()
    const afterOutboxCount = await db.collection(outboxCollection).countDocuments()
    const afterStatusCount = await db.collection(statusCollection).countDocuments()
    const statusRecord = await db.collection(statusCollection).findOne(
      { fileId: 'unknown', validated: false },
      { sort: { timestamp: -1 } }
    )

    expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)
    expect(response.result.message).toContain('Validation failure persisted')
    expect(afterMetadataCount).toBe(beforeMetadataCount)
    expect(afterOutboxCount).toBe(beforeOutboxCount)
    expect(afterStatusCount - beforeStatusCount).toBe(1)
    expect(statusRecord).toBeDefined()
    expect(statusRecord.validated).toBe(false)
  })

  test('should persist status records only when validation fails', async () => {
    const submissionId = `invalid-submission-${Date.now()}`

    const invalidPayload = {
      ...mockScanAndUploadResponse,
      metadata: {
        ...mockScanAndUploadResponse.metadata,
        submissionId,
        crn: '12345' // Invalid type to trigger validation failure
      }
    }

    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/callback',
      payload: invalidPayload
    })

    const metadataRecords = await db.collection(metadataCollection)
      .find({ 'metadata.submissionId': submissionId })
      .toArray()

    const outboxRecords = await db.collection(outboxCollection)
      .find({ 'payload.metadata.submissionId': submissionId })
      .toArray()

    const statusRecords = await db.collection(statusCollection)
      .find({ sbi: mockScanAndUploadResponse.metadata.sbi, validated: false })
      .sort({ timestamp: -1 })
      .limit(2)
      .toArray()

    expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)
    expect(metadataRecords).toHaveLength(0)
    expect(outboxRecords).toHaveLength(0)

    expect(statusRecords).toHaveLength(2)
    statusRecords.forEach((status) => {
      expect(status.validated).toBe(false)
      expect(status.errors).toBeInstanceOf(Array)
      expect(status.errors.length).toBeGreaterThan(0)
    })
  })

  test('should return 201 for invalid metadata.sbi format', async () => {
    const invalidPayload = {
      ...mockScanAndUploadResponse,
      metadata: {
        ...mockScanAndUploadResponse.metadata,
        sbi: '12345' // Should be 9 digits
      }
    }

    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/callback',
      payload: invalidPayload
    })

    expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)
    expect(response.result.message).toContain('Validation failure persisted')
  })

  test('should return 201 for invalid metadata.crn format', async () => {
    const invalidPayload = {
      ...mockScanAndUploadResponse,
      metadata: {
        ...mockScanAndUploadResponse.metadata,
        crn: '123' // Should be 10 digits
      }
    }

    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/callback',
      payload: invalidPayload
    })

    expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)
    expect(response.result.message).toContain('Validation failure persisted')
  })

  test('should return 201 for invalid file upload fileId', async () => {
    const invalidPayload = {
      ...mockScanAndUploadResponse,
      form: {
        'test-file': {
          ...mockScanAndUploadResponse.form['a-file-upload-field'],
          fileId: 'not-a-uuid'
        }
      }
    }

    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/callback',
      payload: invalidPayload
    })

    expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)
    expect(response.result.message).toContain('Validation failure persisted')
  })

  test('should return 201 for unknown fields (strict mode)', async () => {
    const invalidPayload = {
      ...mockScanAndUploadResponse,
      unknownField: 'should-fail'
    }

    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/callback',
      payload: invalidPayload
    })

    expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)
    expect(response.result.message).toContain('Validation failure persisted')
  })

  test('should return 201 with multiple validation errors', async () => {
    const invalidPayload = {
      uploadStatus: 'invalid-status',
      metadata: {
        sbi: '123', // Invalid format
        crn: 'abc' // Invalid format
        // Missing other required fields
      },
      form: {}
    }

    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/callback',
      payload: invalidPayload
    })

    expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)
    expect(response.result.message).toContain('Validation failure persisted')
  })
})

describe('field length bounds', async () => {
  const countAll = async () => ({
    metadata: await db.collection(metadataCollection).countDocuments(),
    outbox: await db.collection(outboxCollection).countDocuments(),
    status: await db.collection(statusCollection).countDocuments()
  })

  const withMetadata = (overrides) => ({
    ...mockScanAndUploadResponse,
    metadata: { ...mockScanAndUploadResponse.metadata, ...overrides }
  })

  test('accepts reference, submissionId and filename at their maximum lengths', async () => {
    const payload = withMetadata({
      reference: 'a'.repeat(schemaConsts.REFERENCE_MAX_LENGTH),
      submissionId: 'b'.repeat(schemaConsts.SUBMISSION_ID_MAX_LENGTH)
    })
    payload.form = {
      ...payload.form,
      'a-file-upload-field': {
        ...payload.form['a-file-upload-field'],
        filename: 'c'.repeat(schemaConsts.FILENAME_MAX_LENGTH)
      }
    }

    const response = await server.inject({ method: 'POST', url: '/api/v1/callback', payload })
    const counts = await countAll()

    expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)
    expect(counts.metadata).toBe(2)
    expect(counts.outbox).toBe(2)
  })

  test.each([
    { field: 'reference', length: schemaConsts.REFERENCE_MAX_LENGTH + 1 },
    { field: 'reference', length: 300000 },
    { field: 'submissionId', length: schemaConsts.SUBMISSION_ID_MAX_LENGTH + 1 }
  ])('persists a validation failure and creates no outbox or metadata document for a $field of $length characters', async ({ field, length }) => {
    const payload = withMetadata({ [field]: 'a'.repeat(length) })
    capturedAuditEvents.length = 0

    const response = await server.inject({ method: 'POST', url: '/api/v1/callback', payload })
    const counts = await countAll()
    const statusRecords = await db.collection(statusCollection).find({}).toArray()

    expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)
    expect(response.result.message).toBe('Validation failure persisted')
    expect(counts.metadata).toBe(0)
    expect(counts.outbox).toBe(0)
    expect(statusRecords).toHaveLength(2)
    expect(capturedAuditEvents).toHaveLength(2)
    expect(JSON.stringify(capturedAuditEvents)).not.toContain('a'.repeat(65))
    expect(JSON.stringify(response.result)).not.toContain('a'.repeat(65))
    statusRecords.forEach((record) => {
      expect(record.validated).toBe(false)
      expect(record.errors).toEqual([expect.objectContaining({ field: `metadata.${field}`, errorType: 'string.max' })])
      // Existing behaviour: the stored value is capped at 256 characters
      expect(record.errors[0].receivedValue.length).toBe(Math.min(length, 256))
    })
  })

  test('fails the whole callback when one rejected file has an over length filename', async () => {
    const payload = JSON.parse(JSON.stringify(mockScanAndUploadResponse))
    capturedAuditEvents.length = 0
    const rejectedFileId = '550e8400-e29b-41d4-a716-446655440030'
    payload.form = {
      'complete-file': payload.form['a-file-upload-field'],
      'rejected-file': {
        fileId: rejectedFileId,
        filename: 'a'.repeat(schemaConsts.FILENAME_MAX_LENGTH + 1),
        contentType: 'application/pdf',
        fileStatus: 'rejected',
        hasError: true,
        errorMessage: 'Virus detected'
      }
    }
    payload.numberOfRejectedFiles = 1

    const response = await server.inject({ method: 'POST', url: '/api/v1/callback', payload })
    const counts = await countAll()
    const statusRecords = await db.collection(statusCollection).find({}).toArray()

    expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)
    expect(response.result.message).toBe('Validation failure persisted')
    expect(counts.metadata).toBe(0)
    expect(counts.outbox).toBe(0)
    expect(capturedAuditEvents).toHaveLength(2)
    expect(JSON.stringify(capturedAuditEvents)).not.toContain('a'.repeat(256))
    expect(JSON.stringify(response.result)).not.toContain('a'.repeat(256))
    expect(statusRecords.map(record => record.fileId).sort()).toEqual(
      [payload.form['complete-file'].fileId, rejectedFileId].sort()
    )
    statusRecords.forEach((record) => {
      expect(record.validated).toBe(false)
      expect(record.errors).toEqual(expect.arrayContaining([
        expect.objectContaining({ field: 'form.rejected-file.filename', errorType: 'string.max' })
      ]))
    })
  })
})

describe('MIME type validation (contentType and detectedContentType)', async () => {
  describe('should accept valid MIME types', async () => {
    const validMimeTypes = [
      'application/pdf',
      'image/jpeg',
      'image/png',
      'text/plain',
      'video/mp4',
      'audio/mpeg',
      // MIME types with plus signs
      'application/ld+json',
      'image/svg+xml',
      'application/atom+xml',
      'application/hal+json',
      // MIME types with dots (vendor types)
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.api+json',
      'application/vnd.oasis.opendocument.text',
      // MIME types with hyphens
      'application/x-www-form-urlencoded',
      'application/x-pkcs7-signature',
      'application/pkcs7-mime',
      'text/x-markdown',
      // MIME types with numbers
      'video/3gpp',
      'video/3gpp2',
      'audio/mp4',
      'application/x-7z-compressed',
      'application/vnd.3gpp.pic-bw-small',
      // MIME types with multiple special characters
      'application/vnd.ms-excel.sheet.macroEnabled.12',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/x-pkcs12',
      // MIME types with allowed special characters (!, #, $, &, ^, _)
      'application/test!type',
      'application/test#type',
      'application/test$type',
      'application/test&type',
      'application/test^type',
      'application/test_type'
    ]

    validMimeTypes.forEach((mimeType) => {
      test(`should accept ${mimeType}`, async () => {
        const payload = {
          ...mockScanAndUploadResponse,
          form: {
            'test-field': {
              ...mockScanAndUploadResponse.form['a-file-upload-field'],
              contentType: mimeType,
              detectedContentType: mimeType
            }
          }
        }

        const response = await server.inject({
          method: 'POST',
          url: '/api/v1/callback',
          payload
        })

        expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)
      })
    })
  })

  describe('should reject invalid MIME types', async () => {
    const invalidMimeTypes = [
      { value: 'applicationpdf', reason: 'missing slash' },
      { value: '/pdf', reason: 'starts with slash' },
      { value: 'application/', reason: 'ends with slash' },
      { value: 'application//pdf', reason: 'double slash' },
      { value: '-application/pdf', reason: 'starts with hyphen' },
      { value: '.application/pdf', reason: 'starts with dot' },
      { value: '+application/pdf', reason: 'starts with plus' },
      { value: 'application/ pdf', reason: 'contains space after slash' },
      { value: 'application /pdf', reason: 'contains space before slash' },
      { value: 'application/pdf test', reason: 'contains space in subtype' },
      { value: 'application@pdf', reason: 'contains invalid character @' },
      { value: 'application/pdf*test', reason: 'contains invalid character *' },
      { value: 'application/pdf(test)', reason: 'contains invalid characters ()' },
      { value: 'application/pdf[test]', reason: 'contains invalid characters []' },
      { value: '', reason: 'empty string' },
      { value: '/', reason: 'only slash' },
      { value: 'application', reason: 'missing subtype' },
      { value: '/application/pdf', reason: 'extra leading slash' },
      { value: 'application/pdf/', reason: 'trailing slash' },
      { value: 'application\\pdf', reason: 'backslash instead of slash' },
      { value: 'application:pdf', reason: 'colon instead of slash' }
    ]

    invalidMimeTypes.forEach(({ value, reason }) => {
      test(`should reject "${value}" (${reason})`, async () => {
        const payload = {
          ...mockScanAndUploadResponse,
          form: {
            'test-field': {
              ...mockScanAndUploadResponse.form['a-file-upload-field'],
              contentType: value
            }
          }
        }

        const response = await server.inject({
          method: 'POST',
          url: '/api/v1/callback',
          payload
        })

        expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)
        expect(response.result.message).toContain('Validation failure persisted')
      })
    })

    test('should reject invalid detectedContentType', async () => {
      const payload = {
        ...mockScanAndUploadResponse,
        form: {
          'test-field': {
            ...mockScanAndUploadResponse.form['a-file-upload-field'],
            detectedContentType: 'invalid-mime-type'
          }
        }
      }

      const response = await server.inject({
        method: 'POST',
        url: '/api/v1/callback',
        payload
      })

      expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)
      expect(response.result.message).toContain('Validation failure persisted')
    })
  })
})

describe('regression tests', async () => {
  test('should still accept valid payloads after validation changes', async () => {
    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/callback',
      payload: mockScanAndUploadResponse
    })

    expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)
    expect(response.result).toHaveProperty('message', 'Metadata created')
    expect(response.result).toHaveProperty('count')
    expect(response.result).toHaveProperty('ids')
  })
})

describe('when the database fails to store the document', async () => {
  test('should return a 500 status code and insert error message', async () => {
    const mockInsertOne = vi.fn().mockResolvedValue({ acknowledged: false })
    // Simulate failure for insertMany (metadata persistence) to trigger 500
    const dbSpy = vi.spyOn(db, 'collection').mockReturnValue({
      insertOne: mockInsertOne,
      insertMany: vi.fn().mockResolvedValue({ acknowledged: false }),
      updateMany: vi.fn().mockResolvedValue({ acknowledged: true })
    })

    try {
      const response = await server.inject({
        method: 'POST',
        url: '/api/v1/callback',
        payload: mockScanAndUploadResponse
      })
      expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_INTERNAL_SERVER_ERROR)
      expect(response.result.message).toBe('An internal server error occurred')
    } finally {
      dbSpy.mockRestore()
    }
  })
})

describe('when the database is unavailable', async () => {
  test('should return a 500 status code and database unavailable message', async () => {
    const dbError = vi.fn().mockRejectedValue(new Error('Database unavailable'))
    const dbSpy = vi.spyOn(db, 'collection').mockReturnValue({
      insertOne: dbError,
      insertMany: dbError,
      updateMany: dbError
    })

    try {
      const response = await server.inject({
        method: 'POST',
        url: '/api/v1/callback',
        payload: mockScanAndUploadResponse
      })

      expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_INTERNAL_SERVER_ERROR)
      expect(response.result.error).toBe('Internal Server Error')
      expect(response.result.message).toBe('An internal server error occurred')
    } finally {
      dbSpy.mockRestore()
    }
  })
})

describe('POST to the /api/v1/callback route — idempotency', async () => {
  let originalCollection

  beforeAll(async () => {
    server = await createServer()
    await server.initialize()

    originalCollection = config.get('mongo.collections.uploadMetadata')
    config.set('mongo.collections.uploadMetadata', 'test-callback-idempotency')
    metadataCollection = config.get('mongo.collections.uploadMetadata')

    // Ensure the unique index exists on the test collection
    await db.collection(metadataCollection).createIndex(
      { 'file.fileId': 1 },
      { name: 'metadata_fileId_idx', unique: true }
    )
  })

  afterAll(async () => {
    await db.collection(metadataCollection).deleteMany({})
    config.set('mongo.collections.uploadMetadata', originalCollection)
    metadataCollection = config.get('mongo.collections.uploadMetadata')
    if (server && typeof server.stop === 'function') {
      await server.stop()
    }
  })

  test('first callback succeeds and creates records', async () => {
    const beforeMetadataCount = await db.collection(metadataCollection).countDocuments()
    const beforeOutboxCount = await db.collection(outboxCollection).countDocuments()

    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/callback',
      payload: mockScanAndUploadResponseSingleFile
    })

    const afterMetadataCount = await db.collection(metadataCollection).countDocuments()
    const afterOutboxCount = await db.collection(outboxCollection).countDocuments()

    expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)
    expect(afterMetadataCount - beforeMetadataCount).toBe(1)
    expect(afterOutboxCount - beforeOutboxCount).toBe(1)
  })

  test('duplicate callback returns 200 without exposing correlationId and creates no new records', async () => {
    // Insert once
    await server.inject({
      method: 'POST',
      url: '/api/v1/callback',
      payload: mockScanAndUploadResponseSingleFile
    })

    const beforeMetadataCount = await db.collection(metadataCollection).countDocuments()
    const beforeOutboxCount = await db.collection(outboxCollection).countDocuments()

    // The correlation id written by the first insert, to compare against after the duplicate.
    const firstDoc = await db.collection(metadataCollection).findOne(
      { 'file.fileId': mockScanAndUploadResponseSingleFile.form['single-file'].fileId },
      { projection: { messaging: 1 } }
    )
    const existingCorrelationId = firstDoc.messaging.correlationId

    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/callback',
      payload: mockScanAndUploadResponseSingleFile
    })

    const afterMetadataCount = await db.collection(metadataCollection).countDocuments()
    const afterOutboxCount = await db.collection(outboxCollection).countDocuments()

    expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_OK)
    expect(response.result.message).toBe('Duplicate callback ignored')
    // The stored correlation id is deliberately not returned to the caller.
    expect(response.result).not.toHaveProperty('correlationId')

    // The stored value wins: a duplicate must not overwrite the correlation id the
    // document was first written with, or the record would stop matching the events
    // already published under it.
    const afterDoc = await db.collection(metadataCollection).findOne(
      { 'file.fileId': mockScanAndUploadResponseSingleFile.form['single-file'].fileId },
      { projection: { messaging: 1 } }
    )
    expect(afterDoc.messaging.correlationId).toBe(existingCorrelationId)

    // No new records created
    expect(afterMetadataCount).toBe(beforeMetadataCount)
    expect(afterOutboxCount).toBe(beforeOutboxCount)
  })

  test('different fileId is processed normally and creates new records', async () => {
    // Insert once with single-file payload (uses baseFileUpload1)
    await server.inject({
      method: 'POST',
      url: '/api/v1/callback',
      payload: mockScanAndUploadResponseSingleFile
    })

    const beforeMetadataCount = await db.collection(metadataCollection).countDocuments()
    const beforeOutboxCount = await db.collection(outboxCollection).countDocuments()

    // Build a payload with a different fileId (baseFileUpload2)
    const payloadWithDifferentFile = {
      uploadStatus: 'ready',
      metadata: baseMetadata,
      form: { 'other-file': baseFileUpload2 },
      numberOfRejectedFiles: 0
    }

    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/callback',
      payload: payloadWithDifferentFile
    })

    const afterMetadataCount = await db.collection(metadataCollection).countDocuments()
    const afterOutboxCount = await db.collection(outboxCollection).countDocuments()

    expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)
    expect(afterMetadataCount - beforeMetadataCount).toBe(1)
    expect(afterOutboxCount - beforeOutboxCount).toBe(1)
  })
})

describe('POST /api/v1/callback — audit event schema validation', async () => {
  let auditServer

  beforeAll(async () => {
    auditServer = await createServer()
    await auditServer.initialize()
  })

  afterAll(async () => {
    vi.restoreAllMocks()
    if (auditServer && typeof auditServer.stop === 'function') {
      await auditServer.stop()
    }
    await db.collection(metadataCollection).deleteMany({})
    await db.collection(outboxCollection).deleteMany({})
    await db.collection(statusCollection).deleteMany({})
  })

  test('emits schema-valid document/created events for each file', async () => {
    capturedAuditEvents.length = 0

    await auditServer.inject({
      method: 'POST',
      url: '/api/v1/callback',
      payload: mockScanAndUploadResponse
    })

    expect(capturedAuditEvents.length).toBeGreaterThan(0)
    capturedAuditEvents.forEach(event => {
      assertValidAuditEvent(event)
      expect(event.audit.entities[0].entity).toBe('document')
      expect(event.audit.entities[0].action).toBe('created')
      expect(event.audit.status).toBe('success')
      expect(event.audit.accounts).toEqual({
        sbi: String(baseMetadata.sbi),
        crn: String(baseMetadata.crn)
      })
    })
  })

  test('emits schema-valid document/failed events for schema validation failures', async () => {
    capturedAuditEvents.length = 0

    const invalidPayload = {
      ...mockScanAndUploadResponse,
      unknownField: 'should-fail'
    }

    const response = await auditServer.inject({
      method: 'POST',
      url: '/api/v1/callback',
      payload: invalidPayload
    })

    expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)
    expect(capturedAuditEvents.length).toBeGreaterThan(0)
    capturedAuditEvents.forEach(event => {
      assertValidAuditEvent(event)
      expect(event.audit.entities[0].entity).toBe('document')
      expect(event.audit.entities[0].action).toBe('failed')
      expect(typeof event.audit.entities[0].entityid).toBe('string')
      expect(event.audit.entities[0].entityid.length).toBeGreaterThan(0)
      expect(event.audit.status).toBe('failure')
      expect(event.audit.details.reason).toBe('payload_validation_failure')
      expect(event.audit.accounts).toEqual({
        sbi: String(baseMetadata.sbi),
        crn: String(baseMetadata.crn)
      })
    })
  })

  test('keeps valid CRN attribution on schema-valid document/failed events when SBI is missing', async () => {
    capturedAuditEvents.length = 0

    const invalidPayload = {
      ...mockScanAndUploadResponse,
      metadata: {
        ...mockScanAndUploadResponse.metadata
      },
      unknownField: 'should-fail'
    }
    delete invalidPayload.metadata.sbi

    const response = await auditServer.inject({
      method: 'POST',
      url: '/api/v1/callback',
      payload: invalidPayload
    })

    expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)
    expect(capturedAuditEvents.length).toBeGreaterThan(0)
    capturedAuditEvents.forEach(event => {
      assertValidAuditEvent(event)
      expect(event.audit.entities[0].entity).toBe('document')
      expect(event.audit.entities[0].action).toBe('failed')
      expect(event.audit.status).toBe('failure')
      expect(event.audit.details.reason).toBe('payload_validation_failure')
      expect(event.audit.accounts).toEqual({ crn: String(baseMetadata.crn) })
    })
  })

  test('omits an invalid CRN from schema-valid document/failed events', async () => {
    capturedAuditEvents.length = 0

    const invalidPayload = {
      ...mockScanAndUploadResponse,
      metadata: { ...mockScanAndUploadResponse.metadata, crn: 'abc' },
      unknownField: 'should-fail'
    }

    const response = await auditServer.inject({
      method: 'POST',
      url: '/api/v1/callback',
      payload: invalidPayload
    })

    expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)
    expect(capturedAuditEvents.length).toBeGreaterThan(0)
    capturedAuditEvents.forEach(event => {
      assertValidAuditEvent(event)
      expect(event.audit.details.reason).toBe('payload_validation_failure')
      expect(event.audit.accounts).toEqual({ sbi: String(baseMetadata.sbi) })
    })
  })
})

describe('POST /api/v1/callback — journey id propagation', async () => {
  const JOURNEY_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7'
  const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

  let journeyServer
  let sessionsCollection

  const payloadWithJourneyId = (journeyId) => ({
    ...mockScanAndUploadResponseSingleFile,
    metadata: { ...mockScanAndUploadResponseSingleFile.metadata, journeyId }
  })

  const readPersisted = async () => {
    const documents = await db.collection(metadataCollection).find({}).toArray()
    const statusRecords = await db.collection(statusCollection).find({}).toArray()
    const outboxEntries = await db.collection(outboxCollection).find({}).toArray()

    return { documents, statusRecords, outboxEntries }
  }

  beforeAll(async () => {
    sessionsCollection = config.get('mongo.collections.sessions')
    journeyServer = await createServer()
    await journeyServer.initialize()
  })

  afterEach(async () => {
    await db.collection(sessionsCollection).deleteMany({ journeyId: JOURNEY_ID })
  })

  afterAll(async () => {
    if (journeyServer && typeof journeyServer.stop === 'function') {
      await journeyServer.stop()
    }
  })

  test('a journey id matching the initiate session becomes the persisted correlation id', async () => {
    await db.collection(sessionsCollection).insertOne({
      uploadId: 'upload-id-for-journey-test',
      journeyId: JOURNEY_ID,
      metadata: mockScanAndUploadResponseSingleFile.metadata,
      timestamp: new Date()
    })

    const response = await journeyServer.inject({
      method: 'POST',
      url: '/api/v1/callback',
      payload: payloadWithJourneyId(JOURNEY_ID)
    })

    const { documents, statusRecords, outboxEntries } = await readPersisted()

    expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)
    expect(documents).toHaveLength(1)
    expect(documents[0].messaging.correlationId).toBe(JOURNEY_ID)
    expect(statusRecords[0].correlationId).toBe(JOURNEY_ID)
    expect(outboxEntries[0].payload.messaging.correlationId).toBe(JOURNEY_ID)
  })

  test('the journey id is kept out of the persisted metadata subdocument', async () => {
    await db.collection(sessionsCollection).insertOne({
      uploadId: 'upload-id-for-journey-test',
      journeyId: JOURNEY_ID,
      metadata: mockScanAndUploadResponseSingleFile.metadata,
      timestamp: new Date()
    })

    await journeyServer.inject({
      method: 'POST',
      url: '/api/v1/callback',
      payload: payloadWithJourneyId(JOURNEY_ID)
    })

    const { documents } = await readPersisted()

    expect(documents[0].metadata).not.toHaveProperty('journeyId')
    expect(documents[0].metadata).toEqual(mockScanAndUploadResponseSingleFile.metadata)
  })

  test('the metadata route still answers 200 after such a callback', async () => {
    await db.collection(sessionsCollection).insertOne({
      uploadId: 'upload-id-for-journey-test',
      journeyId: JOURNEY_ID,
      metadata: mockScanAndUploadResponseSingleFile.metadata,
      timestamp: new Date()
    })

    await journeyServer.inject({
      method: 'POST',
      url: '/api/v1/callback',
      payload: payloadWithJourneyId(JOURNEY_ID)
    })

    const response = await journeyServer.inject({
      method: 'GET',
      url: `/api/v1/metadata/sbi/${mockScanAndUploadResponseSingleFile.metadata.sbi}`
    })

    expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_OK)
    response.result.data.forEach((document) => {
      expect(document.metadata).not.toHaveProperty('journeyId')
    })
  })

  test('a journey id with no matching session falls back to a generated correlation id', async () => {
    const response = await journeyServer.inject({
      method: 'POST',
      url: '/api/v1/callback',
      payload: payloadWithJourneyId(JOURNEY_ID)
    })

    const { documents } = await readPersisted()

    expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)
    expect(documents[0].messaging.correlationId).toMatch(UUID_V4)
    expect(documents[0].messaging.correlationId).not.toBe(JOURNEY_ID)
    expect(documents[0].metadata).not.toHaveProperty('journeyId')
  })

  test('a callback carrying no journey id is still persisted under a generated one', async () => {
    const response = await journeyServer.inject({
      method: 'POST',
      url: '/api/v1/callback',
      payload: mockScanAndUploadResponseSingleFile
    })

    const { documents } = await readPersisted()

    expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)
    expect(documents[0].messaging.correlationId).toMatch(UUID_V4)
  })
})

describe('POST /api/v1/callback — response log carries transaction.id', () => {
  // Regression guard for the whole correlation-scope plan: a unit test cannot catch a
  // future change that moves hapi-pino's own [response] log line outside the scope again,
  // because unit tests call the handler directly rather than going through hapi's response
  // lifecycle event, which is where the [response] line is actually emitted.
  const JOURNEY_ID = '3f29b6b4-8e0a-4c1e-9a2f-6f2f1c0d5b41'

  let logServer
  let sessionsCollection
  let capturedLogs

  const captureJsonLines = (buffer) => {
    buffer
      .toString()
      .split('\n')
      .filter(Boolean)
      .forEach((line) => capturedLogs.push(JSON.parse(line)))
  }

  beforeAll(async () => {
    sessionsCollection = config.get('mongo.collections.sessions')

    capturedLogs = []
    const captureStream = new Writable({
      write (chunk, _encoding, callback) {
        captureJsonLines(chunk)
        callback()
      }
    })

    // A dedicated server, not createServer(), so the hapi-pino stream can be captured
    // deterministically. log.enabled defaults to false in test, and the default
    // pino-pretty transport runs off-thread and can't be read synchronously, so both are
    // overridden here; everything else, including the real mixin, is production code.
    logServer = hapi.server({ port: 0 })
    await logServer.register([
      correlationScope,
      {
        plugin: hapiPino,
        options: {
          ...loggerOptions,
          enabled: true,
          transport: undefined,
          stream: captureStream
        }
      },
      router
    ])
    await logServer.initialize()
  })

  afterEach(async () => {
    capturedLogs.length = 0
    await db.collection(sessionsCollection).deleteMany({ journeyId: JOURNEY_ID })
  })

  afterAll(async () => {
    if (logServer && typeof logServer.stop === 'function') {
      await logServer.stop()
    }
  })

  test('the [response] log line carries the same transaction.id as the handler lines', async () => {
    await db.collection(sessionsCollection).insertOne({
      uploadId: 'upload-id-for-response-log-test',
      journeyId: JOURNEY_ID,
      metadata: mockScanAndUploadResponseSingleFile.metadata,
      timestamp: new Date()
    })

    const response = await logServer.inject({
      method: 'POST',
      url: '/api/v1/callback',
      payload: {
        ...mockScanAndUploadResponseSingleFile,
        metadata: { ...mockScanAndUploadResponseSingleFile.metadata, journeyId: JOURNEY_ID }
      }
    })

    expect(response.statusCode).toBe(httpConstants.HTTP_STATUS_CREATED)

    const responseLogLine = capturedLogs.find((line) => line.msg?.startsWith('[response]'))

    expect(responseLogLine).toBeDefined()
    expect(responseLogLine['transaction.id']).toBe(JOURNEY_ID)
  })
})
