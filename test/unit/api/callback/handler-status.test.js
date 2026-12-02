import { describe, test, expect, vi, beforeEach } from 'vitest'
import { constants as httpConstants } from 'node:http2'

import { uploadCallback } from '../../../../src/api/v1/callback/index.js'
import * as metadataService from '../../../../src/services/metadata-service.js'
import { mockScanAndUploadResponse } from '../../../mocks/cdp-uploader.js'
import * as metricsModule from '../../../../src/api/common/helpers/metrics.js'
import * as validateCallbackModule from '../../../../src/api/v1/callback/validation/validate-callback-payload.js'
import { resolveJourneyId } from '../../../../src/services/journey-correlation-service.js'
import { callbackPayloadSchema } from '../../../../src/api/v1/callback/schema.js'

const mockLogger = vi.hoisted(() => ({
  info: vi.fn(),
  error: vi.fn(),
  warn: vi.fn()
}))

vi.mock('../../../../src/services/metadata-service.js')
vi.mock('../../../../src/api/common/helpers/metrics.js', () => ({ metricsCounter: vi.fn() }))
vi.mock('../../../../src/services/journey-correlation-service.js', () => ({
  resolveJourneyId: vi.fn().mockResolvedValue({ journeyId: RESOLVED_ID, source: 'generated' })
}))
vi.mock('../../../../src/logging/logger.js', () => ({
  createLogger: () => mockLogger
}))
vi.mock('../../../../src/messaging/outbound/audit/send-audit-event.js', () => ({
  sendAuditEvent: vi.fn().mockResolvedValue()
}))

const { RESOLVED_ID } = vi.hoisted(() => ({ RESOLVED_ID: '3f2504e0-4f89-41d3-9a0c-0305e82c3301' }))

const buildMockH = () => ({
  response: (body) => ({
    body,
    code: (status) => ({
      status,
      body,
      takeover: () => ({ status, body })
    })
  })
})

describe('callback handler status enforcement', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
    resolveJourneyId.mockResolvedValue({ journeyId: RESOLVED_ID, source: 'generated' })
  })

  test('non-ready uploadStatus is persisted then returns 201', async () => {
    const payload = { ...mockScanAndUploadResponse, uploadStatus: 'pending' }

    metadataService.persistValidationFailureStatus.mockResolvedValue()

    const result = await uploadCallback.options.handler({ payload }, buildMockH())

    expect(metadataService.persistValidationFailureStatus).toHaveBeenCalledWith(payload, expect.any(Error), RESOLVED_ID)
    expect(result.status).toBe(201)
    expect(result.body).toBeDefined()
  })

  test('ready + complete payload persists metadata and returns 201', async () => {
    const payload = { ...mockScanAndUploadResponse, uploadStatus: 'ready' }

    metadataService.persistMetadataWithOutbox.mockResolvedValue({ insertedCount: 1, insertedIds: { 0: 'abc' } })

    const result = await uploadCallback.options.handler({ payload }, buildMockH())

    expect(metadataService.persistMetadataWithOutbox).toHaveBeenCalledWith(payload, RESOLVED_ID)
    expect(result.status).toBe(201)
    expect(result.body).toEqual({
      message: 'Metadata created',
      count: 1,
      ids: ['abc']
    })
  })

  test('ready + complete payload logs callback persistence with sourceSystem', async () => {
    const payload = { ...mockScanAndUploadResponse, uploadStatus: 'ready' }
    metadataService.persistMetadataWithOutbox.mockResolvedValue({ insertedCount: 1, insertedIds: { 0: 'abc' } })

    await uploadCallback.options.handler({ payload }, buildMockH())

    expect(mockLogger.info).toHaveBeenCalledWith(
      {
        event: {
          type: 'callback_persisted',
          outcome: 'success',
          reference: RESOLVED_ID
        },
        tenant: { message: 'sourceSystem=fcp-sfd-frontend' }
      },
      'Callback metadata persisted'
    )
  })

  test('ready + complete payload logs persistence success without disallowed sourceSystem', async () => {
    const payload = {
      ...mockScanAndUploadResponse,
      uploadStatus: 'ready',
      metadata: { ...mockScanAndUploadResponse.metadata, service: 'unknown-service' }
    }
    metadataService.persistMetadataWithOutbox.mockResolvedValue({ insertedCount: 1, insertedIds: { 0: 'abc' } })

    await uploadCallback.options.handler({ payload }, buildMockH())

    const successCall = mockLogger.info.mock.calls.find(([, message]) =>
      message === 'Callback metadata persisted'
    )
    expect(successCall).toBeDefined()
    expect(successCall[0]).toEqual({
      event: {
        type: 'callback_persisted',
        outcome: 'success',
        reference: RESOLVED_ID
      }
    })
  })

  test('ready + complete payload logs persistence success without sourceSystem when absent', async () => {
    const payload = {
      ...mockScanAndUploadResponse,
      uploadStatus: 'ready',
      metadata: { ...mockScanAndUploadResponse.metadata, service: undefined }
    }
    metadataService.persistMetadataWithOutbox.mockResolvedValue({ insertedCount: 1, insertedIds: { 0: 'abc' } })

    await uploadCallback.options.handler({ payload }, buildMockH())

    const successCall = mockLogger.info.mock.calls.find(([, message]) =>
      message === 'Callback metadata persisted'
    )
    expect(successCall).toBeDefined()
    expect(successCall[0]).toEqual({
      event: {
        type: 'callback_persisted',
        outcome: 'success',
        reference: RESOLVED_ID
      }
    })
  })

  test('ready + rejected payload persists validation failure and returns 201', async () => {
    const { s3Key, s3Bucket, checksumSha256, ...baseFile } = mockScanAndUploadResponse.form['a-file-upload-field']
    const rejectedFile = { ...baseFile, fileStatus: 'rejected', hasError: true, errorMessage: 'Virus detected' }
    const payload = { ...mockScanAndUploadResponse, uploadStatus: 'ready', form: { 'file-1': rejectedFile } }

    metadataService.persistValidationFailureStatus.mockResolvedValue()

    const result = await uploadCallback.options.handler({ payload }, buildMockH())

    expect(metadataService.persistValidationFailureStatus).toHaveBeenCalledWith(payload, expect.any(Error), RESOLVED_ID)
    expect(metadataService.persistMetadataWithOutbox).not.toHaveBeenCalled()
    expect(result.status).toBe(201)
    // Rejected files should trigger unexpected-status metric since fileStatus !== 'complete'
    expect(metricsModule.metricsCounter).toHaveBeenCalledWith('callback_unexpected_status')
  })

  test('duplicate callback returns 200 without exposing correlationId', async () => {
    const payload = { ...mockScanAndUploadResponse, uploadStatus: 'ready' }

    metadataService.persistMetadataWithOutbox.mockResolvedValue({
      duplicate: true,
      correlationId: '123e4567-e89b-12d3-a456-426655440000'
    })

    const result = await uploadCallback.options.handler({ payload }, buildMockH())

    expect(metadataService.persistMetadataWithOutbox).toHaveBeenCalledWith(payload, RESOLVED_ID)
    expect(result.status).toBe(200)
    expect(result.body).toEqual({
      message: 'Duplicate callback ignored'
    })
    expect(mockLogger.info).not.toHaveBeenCalledWith(
      expect.objectContaining({ event: expect.objectContaining({ type: 'callback_persisted' }) }),
      'Callback metadata persisted'
    )
  })

  test('duplicate callback with grouped array form returns 200 without exposing correlationId and does not throw', async () => {
    const groupedPayload = {
      ...mockScanAndUploadResponse,
      uploadStatus: 'ready',
      form: {
        documents: [
          mockScanAndUploadResponse.form['a-file-upload-field'],
          mockScanAndUploadResponse.form['another-file-upload-field']
        ]
      }
    }

    metadataService.persistMetadataWithOutbox.mockResolvedValue({
      duplicate: true,
      correlationId: '123e4567-e89b-12d3-a456-426655440000'
    })

    const result = await uploadCallback.options.handler({ payload: groupedPayload }, buildMockH())

    expect(metadataService.persistMetadataWithOutbox).toHaveBeenCalledWith(groupedPayload, RESOLVED_ID)
    expect(result.status).toBe(200)
    expect(result.body).toEqual({
      message: 'Duplicate callback ignored'
    })
  })

  test('returns 500 when post-Joi validation throws', async () => {
    const payload = { ...mockScanAndUploadResponse, uploadStatus: 'ready' }
    vi.spyOn(validateCallbackModule, 'validateCallbackPayload').mockRejectedValue(new Error('validation exploded'))

    const result = await uploadCallback.options.handler({ payload }, buildMockH())

    expect(result.isBoom).toBe(true)
    expect(result.output.statusCode).toBe(httpConstants.HTTP_STATUS_INTERNAL_SERVER_ERROR)
    expect(mockLogger.info).not.toHaveBeenCalledWith(
      expect.objectContaining({ event: expect.objectContaining({ type: 'callback_persisted' }) }),
      'Callback metadata persisted'
    )
  })

  test('returns validation response when post-Joi validation fails', async () => {
    const payload = { ...mockScanAndUploadResponse, uploadStatus: 'ready' }
    const validationResponse = { status: 201, body: { message: 'Validation failure persisted' } }
    vi.spyOn(validateCallbackModule, 'validateCallbackPayload').mockResolvedValue(validationResponse)

    const result = await uploadCallback.options.handler({ payload }, buildMockH())

    expect(result).toBe(validationResponse)
    expect(metadataService.persistMetadataWithOutbox).not.toHaveBeenCalled()
    expect(mockLogger.info).not.toHaveBeenCalledWith(
      expect.objectContaining({ event: expect.objectContaining({ type: 'callback_persisted' }) }),
      'Callback metadata persisted'
    )
  })

  test('returns 500 when persistence throws', async () => {
    const payload = { ...mockScanAndUploadResponse, uploadStatus: 'ready' }
    vi.spyOn(validateCallbackModule, 'validateCallbackPayload').mockResolvedValue(null)
    metadataService.persistMetadataWithOutbox.mockRejectedValue(new Error('db unavailable'))

    const result = await uploadCallback.options.handler({ payload }, buildMockH())

    expect(result.isBoom).toBe(true)
    expect(result.output.statusCode).toBe(httpConstants.HTTP_STATUS_INTERNAL_SERVER_ERROR)
    expect(mockLogger.info).not.toHaveBeenCalledWith(
      expect.objectContaining({ event: expect.objectContaining({ type: 'callback_persisted' }) }),
      'Callback metadata persisted'
    )
  })
})

describe('uploadCallback validate.failAction', () => {
  const validationError = new Error('payload invalid')
  const request = { payload: { uploadStatus: 'pending' } }

  beforeEach(() => {
    vi.clearAllMocks()
    resolveJourneyId.mockResolvedValue({ journeyId: RESOLVED_ID, source: 'generated' })
  })

  test.each(['reference', 'submissionId'])('does not log the rejected %s or CRN', async (field) => {
    const value = 'private-input-'.repeat(22000)
    const payload = {
      ...mockScanAndUploadResponse,
      metadata: { ...mockScanAndUploadResponse.metadata, [field]: value }
    }
    const { error } = callbackPayloadSchema.validate(payload, { abortEarly: false })
    expect(error?.details[0].type).toBe('string.max')

    await uploadCallback.options.validate.failAction(
      { method: 'post', path: '/api/v1/callback', payload },
      buildMockH(),
      error
    )

    const logs = JSON.stringify(mockLogger.error.mock.calls)
    expect(mockLogger.error).toHaveBeenCalled()
    expect(logs).not.toContain(value.slice(0, 256))
    expect(logs).not.toContain(String(payload.metadata.crn))
  })

  test('does not log a rejected filename or CRN', async () => {
    const filename = 'private-filename-'.repeat(20)
    const payload = {
      ...mockScanAndUploadResponse,
      form: {
        ...mockScanAndUploadResponse.form,
        'a-file-upload-field': {
          ...mockScanAndUploadResponse.form['a-file-upload-field'],
          filename
        }
      }
    }
    const { error } = callbackPayloadSchema.validate(payload, { abortEarly: false })
    expect(error?.details.some(detail => detail.type === 'string.max')).toBe(true)

    await uploadCallback.options.validate.failAction(
      { method: 'post', path: '/api/v1/callback', payload },
      buildMockH(),
      error
    )

    const logs = JSON.stringify(mockLogger.error.mock.calls)
    expect(mockLogger.error).toHaveBeenCalled()
    expect(logs).not.toContain(filename.slice(0, 256))
    expect(logs).not.toContain(String(payload.metadata.crn))
  })

  test('persists validation failure and returns 201 takeover response', async () => {
    metadataService.persistValidationFailureStatus.mockResolvedValue()
    const takeoverResult = { status: httpConstants.HTTP_STATUS_CREATED, body: { message: 'Validation failure persisted' } }
    const mockTakeover = vi.fn().mockReturnValue(takeoverResult)
    const h = {
      response: vi.fn().mockReturnValue({
        code: vi.fn().mockReturnValue({ takeover: mockTakeover })
      })
    }

    const result = await uploadCallback.options.validate.failAction(request, h, validationError)

    expect(metadataService.persistValidationFailureStatus).toHaveBeenCalledWith({ uploadStatus: 'pending', metadata: {} }, validationError, RESOLVED_ID)
    expect(metricsModule.metricsCounter).toHaveBeenCalledWith('callback_validation_failures')
    expect(h.response).toHaveBeenCalledWith({ message: 'Validation failure persisted' })
    expect(mockTakeover).toHaveBeenCalled()
    expect(result).toBe(takeoverResult)
  })

  test('still returns 201 when persistence of validation failure throws', async () => {
    metadataService.persistValidationFailureStatus.mockRejectedValue(new Error('status write failed'))
    const mockTakeover = vi.fn()
    const h = {
      response: vi.fn().mockReturnValue({
        code: vi.fn().mockReturnValue({ takeover: mockTakeover })
      })
    }

    await uploadCallback.options.validate.failAction(request, h, validationError)

    expect(mockTakeover).toHaveBeenCalled()
  })
})
