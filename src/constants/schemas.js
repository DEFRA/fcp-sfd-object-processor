// Schema-related constants for Joi validation and examples
// SBI and CRN ranges must stay in step with docs/asyncapi/v1.yaml, the event
// contract CRM and FDM validate against, and docs/openapi/v1.json.

export const schemaConsts = {
  SBI_MIN: 105000000,
  SBI_MAX: 999999999,
  SBI_EXAMPLE: 105000000,

  CRN_MIN: 1050000000,
  CRN_MAX: 9999999999,
  CRN_EXAMPLE: 1050000000,

  FRN_MIN: 1000000000,
  FRN_MAX: 9999999999,
  FRN_EXAMPLE: 1102658375,

  // Maximum lengths in UTF-16 code units (String.length), not bytes, so a
  // surrogate pair counts as two. They keep each outbox message well inside the
  // SNS publish limit (FLS1-241). REFERENCE_MAX_LENGTH is the 200 character CRM
  // case title maximum in docs/asyncapi/v1.yaml less the 30 characters the title
  // adds around the reference. FILENAME_MAX_LENGTH matches the fileName maximum
  // in the same document.
  REFERENCE_MAX_LENGTH: 170,
  SUBMISSION_ID_MAX_LENGTH: 64,
  FILENAME_MAX_LENGTH: 255,

  UPLOAD_ID_EXAMPLE: '9fcaabe5-77ec-44db-8356-3a6e8dc51b13',
  JOURNEY_ID_EXAMPLE: '550e8400-e29b-41d4-a716-446655440000',
  SUBMISSION_ID_EXAMPLE: 'submission-123',
  UOSR_EXAMPLE: '800000001_submission-123',
  TYPE_EXAMPLE: 'CS_Agreement_Evidence',
  REFERENCE_EXAMPLE: 'user entered reference',
  SERVICE_EXAMPLES: ['fcp-sfd-frontend', 'rps-portal'],
  SERVICE_EXAMPLE: 'fcp-sfd-frontend',

  FILE_ID_EXAMPLE: '9fcaabe5-77ec-44db-8356-3a6e8dc51b13',
  FILENAME_EXAMPLE: 'document.pdf',
  CONTENT_TYPE_EXAMPLE: 'application/pdf',
  FILE_STATUS_ENUM: ['complete', 'rejected', 'pending'],
  FILE_STATUS_EXAMPLE: 'complete',
  HAS_ERROR_EXAMPLE: false,
  ERROR_MESSAGE_EXAMPLE: 'File rejected: virus detected',
  CONTENT_LENGTH_EXAMPLE: 11264,
  CHECKSUM_SHA256_EXAMPLE: 'bng5jOVC6TxEgwTUlX4DikFtDEYEc8vQTsOP0ZAv21c=',
  DETECTED_CONTENT_TYPE_EXAMPLE: 'application/pdf',
  S3_KEY_EXAMPLE: 'scanned/folder/9fcaabe5-77ec-44db-8356-3a6e8dc51b13',
  S3_BUCKET_EXAMPLE: 'fcp-sfd-object-processor-bucket',
  NUMBER_OF_REJECTED_FILES_EXAMPLE: 0,

  // Pagination cursor: the hex form of a MongoDB ObjectId
  CURSOR_LENGTH: 24,
  CURSOR_EXAMPLE: '66f9c1e2a3b4c5d6e7f80912',
  PAGE_SIZE_EXAMPLE: 100
}
