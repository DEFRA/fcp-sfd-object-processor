import Joi from 'joi'
import { schemaConsts } from '../../../constants/schemas.js'
import { config } from '../../../config/index.js'

export const allowedMimeTypes = config.get('cdpUploaderMimeTypes')
// Base64 pattern (accept standard and URL-safe variants)
export const base64Pattern = /^(?:[A-Za-z0-9+/]+=*|[A-Za-z0-9-_]+=*)$/

// Schema validation constants
export const ERROR_MESSAGE_MAX_LENGTH = 2000
const EMPTY_FIELD_MESSAGE = '"{#label}" cannot be empty'

/**
 * Shared conditional rules for file status validation.
 * Applied to both the callback schema and the status endpoint schema.
 */
export function applyFileStatusConditionals (schema) {
  return schema
    .when(Joi.object({ fileStatus: Joi.valid('complete').required() }).unknown(), {
      then: Joi.object({
        s3Key: Joi.required(),
        s3Bucket: Joi.required(),
        checksumSha256: Joi.required(),
        contentLength: Joi.number().integer().min(1).required(),
        hasError: Joi.forbidden(),
        errorMessage: Joi.forbidden(),
        errorCode: Joi.forbidden(),
        errorParams: Joi.forbidden()
      })
    })
    .when(Joi.object({ fileStatus: Joi.valid('rejected').required() }).unknown(), {
      then: Joi.object({
        hasError: Joi.valid(true).required(),
        errorMessage: Joi.string().min(1).required(),
        s3Key: Joi.forbidden(),
        s3Bucket: Joi.forbidden()
      })
    })
}

/**
 * Canonical CDP Uploader file-upload contract.
 *
 * fileStatus: 'complete' | 'rejected' | 'pending'
 * - complete: must have s3Key, s3Bucket, checksumSha256, contentLength > 0; must NOT have hasError/errorMessage/errorCode/errorParams
 * - rejected: must have hasError=true and non-empty errorMessage; must NOT have s3Key/s3Bucket;
 *             detectedContentType and checksumSha256 are allowed (CDP Uploader includes them);
 *             errorCode/errorParams are optional (CDP Uploader additive change, not yet present in every environment)
 * - pending: requires the declared contentType; detectedContentType is optional
 *
 * Exported as `fileUploadSchema` for reuse by callback, status, and initiate endpoints.
 */
const fileUploadBaseSchema = Joi.object({
  fileId: Joi.string()
    .guid({ version: ['uuidv4'] })
    .required()
    .description('Unique identifier for the uploaded file')
    .messages({
      'string.guid': '"{#label}" must be a valid UUID v4'
    })
    .example(schemaConsts.FILE_ID_EXAMPLE).label('fileId'),

  filename: Joi.string()
    .min(1)
    .max(schemaConsts.FILENAME_MAX_LENGTH)
    .required()
    .description(`Original name of the uploaded file, at most ${schemaConsts.FILENAME_MAX_LENGTH} characters`)
    .messages({
      'string.empty': EMPTY_FIELD_MESSAGE,
      'string.max': `filename must be at most ${schemaConsts.FILENAME_MAX_LENGTH} characters`
    })
    .example(schemaConsts.FILENAME_EXAMPLE).label('filename'),

  contentType: Joi.alternatives().conditional('fileStatus', {
    is: 'rejected',
    then: Joi.string().min(1).description('MIME type declared on submission (any non-empty value for rejected files)'),
    otherwise: Joi.string().valid(...allowedMimeTypes).insensitive().required().description('MIME type declared on submission')
  })
    .messages({
      'any.only': '"contentType" must be one of the allowed MIME types'
    })
    .example(schemaConsts.CONTENT_TYPE_EXAMPLE).label('contentType'),

  // Not required: CDP Uploader only populates this when it can detect the MIME
  // type from the file's magic bytes. It is absent for plain text files, and for
  // any file rejected before upload (see cdp-uploader README, "Callback" section).
  detectedContentType: Joi.string()
    .valid(...allowedMimeTypes)
    .insensitive()
    .description('MIME type detected by virus scanning (absent for text-based files or files rejected before upload)')
    .messages({
      'any.only': '"detectedContentType" must be one of the allowed MIME types'
    })
    .example(schemaConsts.DETECTED_CONTENT_TYPE_EXAMPLE).label('detectedContentType'),

  contentLength: Joi.number()
    .integer()
    .min(0)
    .description('Size of the file in bytes')
    .messages({
      'number.min': '"{#label}" must be a non-negative integer',
      'number.integer': '"{#label}" must be an integer'
    })
    .example(schemaConsts.CONTENT_LENGTH_EXAMPLE).label('contentLength'),

  fileStatus: Joi.string()
    .valid(...schemaConsts.FILE_STATUS_ENUM)
    .required()
    .description('Status of the file upload')
    .messages({
      'any.only': `"{#label}" must be one of: ${schemaConsts.FILE_STATUS_ENUM.join(', ')}`
    })
    .example(schemaConsts.FILE_STATUS_EXAMPLE).label('fileStatus'),

  hasError: Joi.boolean().example(schemaConsts.HAS_ERROR_EXAMPLE).label('hasError'),

  errorMessage: Joi.string().min(1).max(ERROR_MESSAGE_MAX_LENGTH).example(schemaConsts.ERROR_MESSAGE_EXAMPLE).label('errorMessage'),

  // Stable lookup key for localisation; not validated against a fixed enum since cdp-uploader owns the list
  errorCode: Joi.string().min(1).max(100).description('Stable error code for localisation (e.g. FILE_TOO_LARGE, WRONG_TYPE)').label('errorCode'),

  errorParams: Joi.object().description('Additional parameters for the error code (e.g. { maxFileSize: 10000000 })').label('errorParams'),

  checksumSha256: Joi.string()
    .pattern(base64Pattern)
    .description('SHA-256 checksum of the file encoded in base64')
    .messages({ 'string.pattern.base': '"{#label}" must be a valid base64 string' })
    .example(schemaConsts.CHECKSUM_SHA256_EXAMPLE).label('checksumSha256'),

  s3Key: Joi.string()
    .min(1)
    .description('S3 object key where the file is stored')
    .messages({ 'string.empty': EMPTY_FIELD_MESSAGE })
    .example(schemaConsts.S3_KEY_EXAMPLE).label('s3Key'),

  s3Bucket: Joi.string()
    .min(1)
    .description('S3 bucket name where the file is stored')
    .messages({ 'string.empty': EMPTY_FIELD_MESSAGE })
    .example(schemaConsts.S3_BUCKET_EXAMPLE).label('s3Bucket')
})

export const fileUploadSchema = applyFileStatusConditionals(fileUploadBaseSchema)
  .strict()
  .description('File upload metadata from CDP Uploader')
  .label('FileUploadMetadata')
