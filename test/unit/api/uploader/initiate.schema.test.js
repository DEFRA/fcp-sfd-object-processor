import { describe, test, expect } from 'vitest'
import { initiatePayloadSchema } from '../../../../src/api/v1/uploader/initiate/schema.js'
import { schemaConsts } from '../../../../src/constants/schemas.js'

const mockValidPayload = {
  redirect: '/upload-complete',
  metadata: {
    sbi: 805000000,
    crn: 9050000000,
    frn: 1102658375,
    submissionId: '1733826312', // sfd-id-check: allow
    type: 'CS_Agreement_Evidence',
    reference: 'user entered reference',
    service: 'fcp-sfd-frontend',
    uosr: '105000000_1733826312' // sfd-id-check: allow
  }
}

describe('initiatePayloadSchema validation', () => {
  describe('valid payloads', () => {
    test('valid complete payload passes validation', () => {
      const { error } = initiatePayloadSchema.validate(mockValidPayload)
      expect(error).toBeUndefined()
    })

    test('valid payload with rps-portal service passes validation', () => {
      const { error } = initiatePayloadSchema.validate({
        ...mockValidPayload,
        metadata: { ...mockValidPayload.metadata, service: 'rps-portal' }
      })
      expect(error).toBeUndefined()
    })
  })

  describe('redirect validation', () => {
    test('missing redirect fails validation', () => {
      const { redirect, ...payload } = mockValidPayload
      const { error } = initiatePayloadSchema.validate(payload)
      expect(error).toBeDefined()
      expect(error.details[0].path).toEqual(['redirect'])
      expect(error.details[0].type).toBe('any.required')
    })

    test('valid relative redirect URL passes validation', () => {
      const { error } = initiatePayloadSchema.validate({
        ...mockValidPayload,
        redirect: '/some/path/to/success'
      })
      expect(error).toBeUndefined()
    })

    test('absolute redirect URL fails validation', () => {
      const { error } = initiatePayloadSchema.validate({
        ...mockValidPayload,
        redirect: 'https://example.com/upload-complete'
      })
      expect(error).toBeDefined()
      expect(error.details[0].path).toEqual(['redirect'])
      expect(error.details[0].type).toBe('string.pattern.base')
    })

    test('protocol-relative redirect URL fails validation', () => {
      const { error } = initiatePayloadSchema.validate({
        ...mockValidPayload,
        redirect: '//evil.com/upload-complete'
      })
      expect(error).toBeDefined()
      expect(error.details[0].path).toEqual(['redirect'])
      expect(error.details[0].type).toBe('string.pattern.base')
    })

    test('redirect not starting with / fails validation', () => {
      const { error } = initiatePayloadSchema.validate({
        ...mockValidPayload,
        redirect: 'not-starting-with-slash'
      })
      expect(error).toBeDefined()
      expect(error.details[0].path).toEqual(['redirect'])
      expect(error.details[0].type).toBe('string.pattern.base')
    })
  })

  describe('metadata validation', () => {
    test('missing metadata fails validation', () => {
      const { metadata, ...payload } = mockValidPayload
      const { error } = initiatePayloadSchema.validate(payload)
      expect(error).toBeDefined()
      expect(error.details[0].path).toEqual(['metadata'])
    })

    test('missing sbi fails validation', () => {
      const { sbi, ...metadata } = mockValidPayload.metadata
      const { error } = initiatePayloadSchema.validate({
        ...mockValidPayload,
        metadata
      })
      expect(error).toBeDefined()
      expect(error.details[0].path).toEqual(['metadata', 'sbi'])
    })

    test('missing crn fails validation', () => {
      const { crn, ...metadata } = mockValidPayload.metadata
      const { error } = initiatePayloadSchema.validate({
        ...mockValidPayload,
        metadata
      })
      expect(error).toBeDefined()
      expect(error.details[0].path).toEqual(['metadata', 'crn'])
    })

    test('missing frn fails validation', () => {
      const { frn, ...metadata } = mockValidPayload.metadata
      const { error } = initiatePayloadSchema.validate({
        ...mockValidPayload,
        metadata
      })
      expect(error).toBeDefined()
      expect(error.details[0].path).toEqual(['metadata', 'frn'])
    })

    test('missing submissionId fails validation', () => {
      const { submissionId, ...metadata } = mockValidPayload.metadata
      const { error } = initiatePayloadSchema.validate({
        ...mockValidPayload,
        metadata
      })
      expect(error).toBeDefined()
      expect(error.details[0].path).toEqual(['metadata', 'submissionId'])
    })

    test('missing type fails validation', () => {
      const { type, ...metadata } = mockValidPayload.metadata
      const { error } = initiatePayloadSchema.validate({
        ...mockValidPayload,
        metadata
      })
      expect(error).toBeDefined()
      expect(error.details[0].path).toEqual(['metadata', 'type'])
    })

    test('invalid type value fails validation', () => {
      const { error } = initiatePayloadSchema.validate({
        ...mockValidPayload,
        metadata: { ...mockValidPayload.metadata, type: 'Some@NewType' }
      })
      expect(error).toBeDefined()
      expect(error.details[0].type).toBe('any.only')
      expect(error.message).toContain('type must be one of:')
      expect(error.message).toContain('CS_Agreement_Evidence')
    })

    test('missing reference fails validation', () => {
      const { reference, ...metadata } = mockValidPayload.metadata
      const { error } = initiatePayloadSchema.validate({
        ...mockValidPayload,
        metadata
      })
      expect(error).toBeDefined()
      expect(error.details[0].path).toEqual(['metadata', 'reference'])
    })

    test('missing service fails validation', () => {
      const { service, ...metadata } = mockValidPayload.metadata
      const { error } = initiatePayloadSchema.validate({
        ...mockValidPayload,
        metadata
      })
      expect(error).toBeDefined()
      expect(error.details[0].path).toEqual(['metadata', 'service'])
    })

    test('missing uosr fails validation', () => {
      const { uosr, ...metadata } = mockValidPayload.metadata
      const { error } = initiatePayloadSchema.validate({
        ...mockValidPayload,
        metadata
      })
      expect(error).toBeDefined()
      expect(error.details[0].path).toEqual(['metadata', 'uosr'])
    })

    test('invalid sbi format fails validation', () => {
      const { error } = initiatePayloadSchema.validate({
        ...mockValidPayload,
        metadata: { ...mockValidPayload.metadata, sbi: 123 }
      })
      expect(error).toBeDefined()
      expect(error.details[0].path).toEqual(['metadata', 'sbi'])
    })

    test('invalid crn format fails validation', () => {
      const { error } = initiatePayloadSchema.validate({
        ...mockValidPayload,
        metadata: { ...mockValidPayload.metadata, crn: 123 }
      })
      expect(error).toBeDefined()
      expect(error.details[0].path).toEqual(['metadata', 'crn'])
    })

    test('invalid service value fails validation', () => {
      const { error } = initiatePayloadSchema.validate({
        ...mockValidPayload,
        metadata: { ...mockValidPayload.metadata, service: 'invalid-service' }
      })
      expect(error).toBeDefined()
      expect(error.details[0].path).toEqual(['metadata', 'service'])
      expect(error.details[0].type).toBe('any.only')
    })
  })

  describe('metadata length bounds', () => {
    const boundedFields = [
      { field: 'reference', max: schemaConsts.REFERENCE_MAX_LENGTH, expectedMax: 170 },
      { field: 'submissionId', max: schemaConsts.SUBMISSION_ID_MAX_LENGTH, expectedMax: 64 }
    ]

    test.each(boundedFields)('$field maximum preserves the agreed limit of $expectedMax code units', ({ max, expectedMax }) => {
      expect(max).toBe(expectedMax)
    })

    test.each(boundedFields)('$field at its maximum length passes validation', ({ field, max }) => {
      const { error } = initiatePayloadSchema.validate({
        ...mockValidPayload,
        metadata: { ...mockValidPayload.metadata, [field]: 'a'.repeat(max) }
      })
      expect(error).toBeUndefined()
    })

    test.each(boundedFields)('$field counts a surrogate pair as two UTF-16 code units', ({ field, max }) => {
      const value = '😀'.repeat(max / 2)
      const accepted = initiatePayloadSchema.validate({
        ...mockValidPayload,
        metadata: { ...mockValidPayload.metadata, [field]: value }
      })
      const rejected = initiatePayloadSchema.validate({
        ...mockValidPayload,
        metadata: { ...mockValidPayload.metadata, [field]: `${value}a` }
      })
      expect(accepted.error).toBeUndefined()
      expect(rejected.error?.details[0].type).toBe('string.max')
    })

    test.each(boundedFields)('$field one character over its maximum fails with a message naming the field', ({ field, max }) => {
      const { error } = initiatePayloadSchema.validate({
        ...mockValidPayload,
        metadata: { ...mockValidPayload.metadata, [field]: 'a'.repeat(max + 1) }
      })
      expect(error).toBeDefined()
      expect(error.details[0].path).toEqual(['metadata', field])
      expect(error.details[0].type).toBe('string.max')
      expect(error.details[0].message).toBe(`${field} must be at most ${max} characters`)
    })

    test.each(boundedFields)('$field over its maximum does not echo the value in the error message', ({ field, max }) => {
      const value = 'q'.repeat(max + 1)
      const { error } = initiatePayloadSchema.validate({
        ...mockValidPayload,
        metadata: { ...mockValidPayload.metadata, [field]: value }
      })
      expect(error.message).not.toContain(value)
    })

    test('a reference of 170 multi-byte characters passes, so the bound counts characters not bytes', () => {
      // 'é' is one character but two bytes in UTF-8, so this value is 340 bytes long
      const reference = 'é'.repeat(schemaConsts.REFERENCE_MAX_LENGTH)
      expect(Buffer.byteLength(reference, 'utf8')).toBeGreaterThan(schemaConsts.REFERENCE_MAX_LENGTH)

      const { error } = initiatePayloadSchema.validate({
        ...mockValidPayload,
        metadata: { ...mockValidPayload.metadata, reference }
      })
      expect(error).toBeUndefined()
    })
  })

  describe('strict mode', () => {
    test('unknown top-level fields are rejected', () => {
      const { error } = initiatePayloadSchema.validate({
        ...mockValidPayload,
        unknownField: 'should-fail'
      })
      expect(error).toBeDefined()
      expect(error.details[0].type).toBe('object.unknown')
    })

    test('unknown metadata fields are rejected', () => {
      const { error } = initiatePayloadSchema.validate({
        ...mockValidPayload,
        metadata: { ...mockValidPayload.metadata, extraField: 'should-fail' }
      })
      expect(error).toBeDefined()
      expect(error.details[0].type).toBe('object.unknown')
    })

    test('a client-supplied metadata.journeyId is rejected', () => {
      // The journey id is minted server-side at initiate. A caller naming their own
      // could attach their upload to another journey's records.
      const { error } = initiatePayloadSchema.validate({
        ...mockValidPayload,
        metadata: { ...mockValidPayload.metadata, journeyId: '550e8400-e29b-41d4-a716-446655440000' }
      })
      expect(error).toBeDefined()
      expect(error.details[0].type).toBe('object.unknown')
      expect(error.details[0].path).toEqual(['metadata', 'journeyId'])
    })
  })
})
