import { describe, test, expect } from 'vitest'
import { callbackPayloadSchema } from '../../../../src/api/v1/callback/schema.js'
import { schemaConsts } from '../../../../src/constants/schemas.js'
import { mockScanAndUploadResponse } from '../../../mocks/cdp-uploader.js'

describe('callbackPayloadSchema validation', () => {
  // Use mock data from CDP uploader as baseline for valid payloads
  const validPayload = mockScanAndUploadResponse

  describe('Top-level payload validation', () => {
    test('valid complete payload passes validation', () => {
      const { error } = callbackPayloadSchema.validate(validPayload)
      expect(error).toBeUndefined()
    })

    test('missing uploadStatus fails validation', () => {
      const { uploadStatus, ...payload } = validPayload
      const { error } = callbackPayloadSchema.validate(payload)
      expect(error).toBeDefined()
      expect(error.details[0].path).toEqual(['uploadStatus'])
      expect(error.details[0].type).toBe('any.required')
    })

    test('uploadStatus "ready" passes validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        uploadStatus: 'ready'
      })
      expect(error).toBeUndefined()
    })

    test('uploadStatus "initiated" passes validation', () => {
      const { numberOfRejectedFiles, ...payloadWithoutRejectedFiles } = validPayload
      const { error } = callbackPayloadSchema.validate({
        ...payloadWithoutRejectedFiles,
        uploadStatus: 'initiated'
      })
      expect(error).toBeUndefined()
    })

    test('uploadStatus "pending" passes validation', () => {
      const { numberOfRejectedFiles, ...payloadWithoutRejectedFiles } = validPayload
      const { error } = callbackPayloadSchema.validate({
        ...payloadWithoutRejectedFiles,
        uploadStatus: 'pending'
      })
      expect(error).toBeUndefined()
    })

    test('invalid uploadStatus enum fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        uploadStatus: 'invalid-status'
      })
      expect(error).toBeDefined()
      expect(error.details[0].path).toEqual(['uploadStatus'])
      expect(error.details[0].type).toBe('any.only')
    })

    test('missing metadata fails validation', () => {
      const { metadata, ...payload } = validPayload
      const { error } = callbackPayloadSchema.validate(payload)
      expect(error).toBeDefined()
      expect(error.details[0].path).toEqual(['metadata'])
    })

    test('missing form fails validation', () => {
      const { form, ...payload } = validPayload
      const { error } = callbackPayloadSchema.validate(payload)
      expect(error).toBeDefined()
      expect(error.details[0].path).toEqual(['form'])
    })

    test('negative numberOfRejectedFiles fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        numberOfRejectedFiles: -1
      })
      expect(error).toBeDefined()
      expect(error.details[0].path).toEqual(['numberOfRejectedFiles'])
    })

    test('non-integer numberOfRejectedFiles fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        numberOfRejectedFiles: 3.14
      })
      expect(error).toBeDefined()
      expect(error.details[0].path).toEqual(['numberOfRejectedFiles'])
    })

    test('numberOfRejectedFiles defaults to 0 when uploadStatus is ready', () => {
      const { numberOfRejectedFiles, ...payload } = validPayload
      const { error, value } = callbackPayloadSchema.validate({ ...payload, uploadStatus: 'ready' })
      expect(error).toBeUndefined()
      expect(value.numberOfRejectedFiles).toBe(0)
    })

    test('numberOfRejectedFiles is forbidden when uploadStatus is pending', () => {
      const { numberOfRejectedFiles, ...payloadWithoutRejectedFiles } = validPayload
      const { error } = callbackPayloadSchema.validate({
        ...payloadWithoutRejectedFiles,
        uploadStatus: 'pending',
        numberOfRejectedFiles: 0
      })
      expect(error).toBeDefined()
      expect(error.details[0].path).toEqual(['numberOfRejectedFiles'])
      expect(error.details[0].type).toBe('any.unknown')
    })

    test('numberOfRejectedFiles is forbidden when uploadStatus is initiated', () => {
      const { numberOfRejectedFiles, ...payloadWithoutRejectedFiles } = validPayload
      const { error } = callbackPayloadSchema.validate({
        ...payloadWithoutRejectedFiles,
        uploadStatus: 'initiated',
        numberOfRejectedFiles: 0
      })
      expect(error).toBeDefined()
      expect(error.details[0].path).toEqual(['numberOfRejectedFiles'])
      expect(error.details[0].type).toBe('any.unknown')
    })

    test('missing numberOfRejectedFiles passes when uploadStatus is initiated', () => {
      const { numberOfRejectedFiles, ...payloadWithoutRejectedFiles } = validPayload
      const { error } = callbackPayloadSchema.validate({
        ...payloadWithoutRejectedFiles,
        uploadStatus: 'initiated'
      })
      expect(error).toBeUndefined()
    })

    test('unknown top-level field fails strict validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        extraField: 'not allowed'
      })
      expect(error).toBeDefined()
      expect(error.details[0].type).toBe('object.unknown')
    })
  })

  describe('Metadata validation', () => {
    test('accepts SBI and CRN at agreed lower bounds', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata: { ...validPayload.metadata, sbi: schemaConsts.SBI_MIN, crn: schemaConsts.CRN_MIN }
      })
      expect(error).toBeUndefined()
    })

    test('rejects SBI one below agreed lower bound', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata: { ...validPayload.metadata, sbi: schemaConsts.SBI_MIN - 1 }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('sbi') && d.type === 'number.min')).toBe(true)
    })

    test('rejects CRN one below agreed lower bound', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata: { ...validPayload.metadata, crn: schemaConsts.CRN_MIN - 1 }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('crn') && d.type === 'number.min')).toBe(true)
    })

    test('accepts SBI and CRN at upper bounds', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata: { ...validPayload.metadata, sbi: schemaConsts.SBI_MAX, crn: schemaConsts.CRN_MAX }
      })
      expect(error).toBeUndefined()
    })

    test('accepts the contract lower bounds published in docs/asyncapi/v1.yaml', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata: { ...validPayload.metadata, sbi: 805000000, crn: 9050000000 }
      })
      expect(error).toBeUndefined()
    })

    test('rejects an SBI below the contract lower bound published in docs/asyncapi/v1.yaml', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata: { ...validPayload.metadata, sbi: 104999999 }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('sbi') && d.type === 'number.min')).toBe(true)
    })

    test('rejects a CRN below the contract lower bound published in docs/asyncapi/v1.yaml', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata: { ...validPayload.metadata, crn: 1049999999 }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('crn') && d.type === 'number.min')).toBe(true)
    })

    test('missing sbi fails validation', () => {
      const { sbi, ...metadata } = validPayload.metadata
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('sbi'))).toBe(true)
    })

    test('invalid sbi type (string) fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata: { ...validPayload.metadata, sbi: 'abc123456' } // pragma: allowlist secret
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('sbi') && d.type === 'number.base')).toBe(true)
    })

    test('invalid sbi length (too short) fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata: { ...validPayload.metadata, sbi: 12345 }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('sbi') && d.type === 'number.min')).toBe(true)
    })

    test('invalid sbi length (too long) fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata: { ...validPayload.metadata, sbi: 1234567890 }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('sbi') && d.type === 'number.max')).toBe(true)
    })

    test('non-integer sbi fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata: { ...validPayload.metadata, sbi: 805000000.5 }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('sbi') && d.type === 'number.integer')).toBe(true)
    })

    test('missing crn fails validation', () => {
      const { crn, ...metadata } = validPayload.metadata
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('crn'))).toBe(true)
    })

    test('invalid crn type (string) fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata: { ...validPayload.metadata, crn: 'abc1234567' } // pragma: allowlist secret
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('crn') && d.type === 'number.base')).toBe(true)
    })

    test('invalid crn length (too short) fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata: { ...validPayload.metadata, crn: 123 }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('crn') && d.type === 'number.min')).toBe(true)
    })

    test('invalid crn length (too long) fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata: { ...validPayload.metadata, crn: 12345678901 }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('crn') && d.type === 'number.max')).toBe(true)
    })

    test('non-integer crn fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata: { ...validPayload.metadata, crn: 9050000000.5 }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('crn') && d.type === 'number.integer')).toBe(true)
    })

    test('missing frn fails validation', () => {
      const { frn, ...metadata } = validPayload.metadata
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('frn'))).toBe(true)
    })

    test('invalid frn type (string) fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata: { ...validPayload.metadata, frn: 'abc1234567' } // pragma: allowlist secret
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('frn') && d.type === 'number.base')).toBe(true)
    })

    test('invalid frn length (too short) fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata: { ...validPayload.metadata, frn: 123 }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('frn') && d.type === 'number.min')).toBe(true)
    })

    test('invalid frn length (too long) fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata: { ...validPayload.metadata, frn: 12345678901 }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('frn') && d.type === 'number.max')).toBe(true)
    })

    test('non-integer frn fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata: { ...validPayload.metadata, frn: 1102658375.5 }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('frn') && d.type === 'number.integer')).toBe(true)
    })

    test('missing submissionId fails validation', () => {
      const { submissionId, ...metadata } = validPayload.metadata
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('submissionId'))).toBe(true)
    })

    test('missing uosr fails validation', () => {
      const { type, ...metadata } = validPayload.metadata
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('type'))).toBe(true)
    })

    test('invalid type value fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata: { ...validPayload.metadata, type: 'Invalid@Type' }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('type') && d.type === 'any.only')).toBe(true)
    })

    test('missing reference fails validation', () => {
      const { reference, ...metadata } = validPayload.metadata
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('reference'))).toBe(true)
    })

    test('missing service fails validation', () => {
      const { service, ...metadata } = validPayload.metadata
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('service'))).toBe(true)
    })

    test('invalid service enum fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata: { ...validPayload.metadata, service: 'unknown-service' }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('service') && d.type === 'any.only')).toBe(true)
    })

    test('unknown metadata field fails strict validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata: { ...validPayload.metadata, extraField: 'not allowed' }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.type === 'object.unknown')).toBe(true)
    })

    test('accepts a metadata.journeyId echoed back by CDP Uploader', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata: { ...validPayload.metadata, journeyId: '550e8400-e29b-41d4-a716-446655440000' }
      })
      expect(error).toBeUndefined()
    })

    test('accepts a payload whose metadata has no journeyId', () => {
      const { error } = callbackPayloadSchema.validate(validPayload)
      expect(error).toBeUndefined()
    })

    test('accepts a malformed metadata.journeyId without erroring', () => {
      // A schema failure here would divert to failAction and persist a validation
      // failure, discarding a legitimate upload's metadata. The id is validated
      // strictly at the boundary in resolveJourneyId instead.
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata: { ...validPayload.metadata, journeyId: 12345 }
      })
      expect(error).toBeUndefined()
    })
  })

  describe('Metadata length bounds', () => {
    const boundedFields = [
      { field: 'reference', max: schemaConsts.REFERENCE_MAX_LENGTH },
      { field: 'submissionId', max: schemaConsts.SUBMISSION_ID_MAX_LENGTH }
    ]

    test.each(boundedFields)('$field at its maximum length passes validation', ({ field, max }) => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata: { ...validPayload.metadata, [field]: 'a'.repeat(max) }
      })
      expect(error).toBeUndefined()
    })

    test.each(boundedFields)('$field one character over its maximum fails with a message naming the field', ({ field, max }) => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        metadata: { ...validPayload.metadata, [field]: 'a'.repeat(max + 1) }
      })
      expect(error).toBeDefined()
      expect(error.details).toEqual([expect.objectContaining({
        path: ['metadata', field],
        type: 'string.max',
        message: `${field} must be at most ${max} characters`
      })])
    })
  })

  describe('File upload validation', () => {
    const validFileUpload = validPayload.form['a-file-upload-field']

    test('missing fileId fails validation', () => {
      const { fileId, ...fileUpload } = validFileUpload
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: { 'test-file': fileUpload }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('fileId'))).toBe(true)
    })

    test('invalid fileId UUID format fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: {
          'test-file': { ...validFileUpload, fileId: 'not-a-uuid' }
        }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('fileId') && d.type === 'string.guid')).toBe(true)
    })

    test('missing filename fails validation', () => {
      const { filename, ...fileUpload } = validFileUpload
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: { 'test-file': fileUpload }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('filename'))).toBe(true)
    })

    test('empty filename fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: {
          'test-file': { ...validFileUpload, filename: '' }
        }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('filename') && d.type === 'string.empty')).toBe(true)
    })

    test('filename maximum preserves the agreed limit of 255 code units', () => {
      expect(schemaConsts.FILENAME_MAX_LENGTH).toBe(255)
    })

    test('filename at its maximum length passes validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: {
          'test-file': { ...validFileUpload, filename: 'a'.repeat(schemaConsts.FILENAME_MAX_LENGTH) }
        }
      })
      expect(error).toBeUndefined()
    })

    test('filename of 255 multi-byte characters passes, so the bound counts characters not bytes', () => {
      const filename = 'é'.repeat(schemaConsts.FILENAME_MAX_LENGTH)
      expect(Buffer.byteLength(filename, 'utf8')).toBeGreaterThan(schemaConsts.FILENAME_MAX_LENGTH)

      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: { 'test-file': { ...validFileUpload, filename } }
      })
      expect(error).toBeUndefined()
    })

    test('filename counts a surrogate pair as two UTF-16 code units', () => {
      const filename = '😀'.repeat(127) + 'a'
      const validateFilename = (value) => callbackPayloadSchema.validate({
        ...validPayload,
        form: { 'test-file': { ...validFileUpload, filename: value } }
      })
      expect(validateFilename(filename).error).toBeUndefined()
      expect(validateFilename(`${filename}a`).error?.details[0].type).toBe('string.max')
    })

    test('filename one character over its maximum fails with a message naming the field', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: {
          'test-file': { ...validFileUpload, filename: 'a'.repeat(schemaConsts.FILENAME_MAX_LENGTH + 1) }
        }
      })
      expect(error).toBeDefined()
      expect(error.details).toEqual([expect.objectContaining({
        path: ['form', 'test-file', 'filename'],
        type: 'string.max',
        message: `filename must be at most ${schemaConsts.FILENAME_MAX_LENGTH} characters`
      })])
    })

    test('an over length filename on a rejected file fails validation', () => {
      const rejectedFile = {
        fileId: '550e8400-e29b-41d4-a716-446655440001',
        filename: 'a'.repeat(schemaConsts.FILENAME_MAX_LENGTH + 1),
        contentType: 'application/pdf',
        fileStatus: 'rejected',
        hasError: true,
        errorMessage: 'File contains virus'
      }
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: { 'good-file': validFileUpload, 'rejected-file': rejectedFile }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('rejected-file') && d.type === 'string.max')).toBe(true)
    })

    test('complete file missing contentType fails validation', () => {
      const { contentType, ...fileUpload } = validFileUpload
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: { 'test-file': fileUpload }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('contentType'))).toBe(true)
    })

    test('invalid contentType format fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: {
          'test-file': { ...validFileUpload, contentType: 'not-a-mime-type' }
        }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('contentType') && d.type === 'any.only')).toBe(true)
    })

    test('case-variant allowed contentType passes validation and preserves its value', () => {
      const contentType = 'APPLICATION/VND.MS-EXCEL.SHEET.MACROENABLED.12'
      const { error, value } = callbackPayloadSchema.validate({
        ...validPayload,
        form: {
          'test-file': { ...validFileUpload, contentType }
        }
      })

      expect(error).toBeUndefined()
      expect(value.form['test-file'].contentType).toBe(contentType)
    })

    test('camel-case allowed contentType passes validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: {
          'test-file': {
            ...validFileUpload,
            contentType: 'application/vnd.ms-excel.sheet.macroEnabled.12'
          }
        }
      })

      expect(error).toBeUndefined()
    })

    test('unsupported contentType still fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: {
          'test-file': { ...validFileUpload, contentType: 'application/zip' }
        }
      })

      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('contentType') && d.type === 'any.only')).toBe(true)
    })

    test('matching contentType and detectedContentType passes validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: {
          'test-file': { ...validFileUpload, contentType: 'application/pdf', detectedContentType: 'application/pdf' }
        }
      })
      expect(error).toBeUndefined()
    })

    test('missing fileStatus fails validation', () => {
      const { fileStatus, ...fileUpload } = validFileUpload
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: { 'test-file': fileUpload }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('fileStatus'))).toBe(true)
    })

    test('invalid fileStatus enum fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: {
          'test-file': { ...validFileUpload, fileStatus: 'invalid-status' }
        }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('fileStatus') && d.type === 'any.only')).toBe(true)
    })

    test('missing contentLength fails validation', () => {
      const { contentLength, ...fileUpload } = validFileUpload
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: { 'test-file': fileUpload }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('contentLength'))).toBe(true)
    })

    test('negative contentLength fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: {
          'test-file': { ...validFileUpload, contentLength: -1 }
        }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('contentLength') && d.type === 'number.min')).toBe(true)
    })

    test('non-integer contentLength fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: {
          'test-file': { ...validFileUpload, contentLength: 1234.56 }
        }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('contentLength') && d.type === 'number.integer')).toBe(true)
    })

    test('missing checksumSha256 fails validation', () => {
      const { checksumSha256, ...fileUpload } = validFileUpload
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: { 'test-file': fileUpload }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('checksumSha256'))).toBe(true)
    })

    test('invalid checksumSha256 format fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: {
          'test-file': { ...validFileUpload, checksumSha256: 'not-base64!' }
        }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('checksumSha256') && d.type === 'string.pattern.base')).toBe(true)
    })

    test('missing detectedContentType passes validation (absent for text-based or rejected-before-upload files)', () => {
      const { detectedContentType, ...fileUpload } = validFileUpload
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: { 'test-file': fileUpload }
      })
      expect(error).toBeUndefined()
    })

    test('invalid detectedContentType format fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: {
          'test-file': { ...validFileUpload, detectedContentType: 'invalid' }
        }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('detectedContentType') && d.type === 'any.only')).toBe(true)
    })

    test('case-variant allowed detectedContentType passes validation and preserves its value', () => {
      const detectedContentType = 'APPLICATION/VND.MS-EXCEL.SHEET.MACROENABLED.12'
      const { error, value } = callbackPayloadSchema.validate({
        ...validPayload,
        form: {
          'test-file': { ...validFileUpload, detectedContentType }
        }
      })

      expect(error).toBeUndefined()
      expect(value.form['test-file'].detectedContentType).toBe(detectedContentType)
    })

    test('camel-case allowed detectedContentType passes validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: {
          'test-file': {
            ...validFileUpload,
            detectedContentType: 'application/vnd.ms-word.document.macroEnabled.12'
          }
        }
      })

      expect(error).toBeUndefined()
    })

    test('unsupported detectedContentType still fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: {
          'test-file': { ...validFileUpload, detectedContentType: 'application/zip' }
        }
      })

      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('detectedContentType') && d.type === 'any.only')).toBe(true)
    })

    test('missing s3Key fails validation', () => {
      const { s3Key, ...fileUpload } = validFileUpload
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: { 'test-file': fileUpload }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('s3Key'))).toBe(true)
    })

    test('empty s3Key fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: {
          'test-file': { ...validFileUpload, s3Key: '' }
        }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('s3Key') && d.type === 'string.empty')).toBe(true)
    })

    test('missing s3Bucket fails validation', () => {
      const { s3Bucket, ...fileUpload } = validFileUpload
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: { 'test-file': fileUpload }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('s3Bucket'))).toBe(true)
    })

    test('empty s3Bucket fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: {
          'test-file': { ...validFileUpload, s3Bucket: '' }
        }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('s3Bucket') && d.type === 'string.empty')).toBe(true)
    })

    test('unknown file upload field fails strict validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: {
          'test-file': { ...validFileUpload, extraField: 'not allowed' }
        }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.type === 'object.unknown')).toBe(true)
    })
  })

  describe('Form validation', () => {
    test('numberOfRejectedFiles can equal total files when all files are rejected', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        numberOfRejectedFiles: 2
      })
      expect(error).toBeUndefined()
    })

    test('form with only string fields (no file uploads) fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: {
          'text-field-1': 'value1',
          'text-field-2': 'value2'
        }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.type === 'object.min')).toBe(true)
    })

    test('form with mixed string and file upload passes validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: {
          'text-field': 'some text value',
          'file-field': validPayload.form['a-file-upload-field']
        }
      })
      expect(error).toBeUndefined()
    })

    test('form with multiple file uploads passes validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: {
          'file-1': validPayload.form['a-file-upload-field'],
          'file-2': validPayload.form['another-file-upload-field']
        }
      })
      expect(error).toBeUndefined()
    })

    test('empty form object fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: {}
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.type === 'object.min')).toBe(true)
    })

    test('form with array of file uploads passes validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: {
          documents: [
            validPayload.form['a-file-upload-field'],
            validPayload.form['another-file-upload-field']
          ]
        }
      })
      expect(error).toBeUndefined()
    })

    test('form with single file upload in array passes validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: {
          documents: [validPayload.form['a-file-upload-field']]
        }
      })
      expect(error).toBeUndefined()
    })

    test('form with mixed string fields and array of file uploads passes validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: {
          'text-field': 'some text value',
          documents: [
            validPayload.form['a-file-upload-field'],
            validPayload.form['another-file-upload-field']
          ]
        }
      })
      expect(error).toBeUndefined()
    })

    test('form with empty array fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: {
          documents: []
        }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.type === 'object.min')).toBe(true)
    })

    test('form with array containing only strings fails validation', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: {
          documents: ['string1', 'string2']
        }
      })
      expect(error).toBeDefined()
      // Array items don't match the schema (expected file upload objects)
      expect(error.details.some(d => d.path.includes('documents'))).toBe(true)
    })

    test('form with array of mixed valid and invalid file objects fails on invalid object', () => {
      const { error } = callbackPayloadSchema.validate({
        ...validPayload,
        form: {
          documents: [
            validPayload.form['a-file-upload-field'],
            { ...validPayload.form['another-file-upload-field'], fileId: 'not-a-uuid' }
          ]
        }
      })
      expect(error).toBeDefined()
      expect(error.details.some(d => d.path.includes('fileId') && d.type === 'string.guid')).toBe(true)
    })
  })
})
