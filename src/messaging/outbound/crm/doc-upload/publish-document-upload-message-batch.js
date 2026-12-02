import { BatchRequestTooLongException } from '@aws-sdk/client-sns'

import { createLogger } from '../../../../logging/logger.js'
import { config } from '../../../../config/index.js'
import { runWithCorrelationId } from '../../../../logging/correlation-id-store.js'
import { MAX_SNS_MESSAGE_BYTES, MESSAGE_TOO_LARGE_CODE } from '../../../../constants/outbox.js'
import { snsClient } from '../../../sns/client.js'
import { publishBatch } from '../../../sns/publish-batch.js'
import { buildDocumentUploadMessageBatch } from './build-document-upload-message-batch.js'
import { toTenantMessage, sanitizeSourceSystem } from '../../../../logging/tenant-message.js'

const snsTopic = config.get('aws.messaging.topics.documentUploadEvents')

const logger = createLogger()

// A batch can hold entries from more than one source system, so this line carries the
// distinct set under its own key. A filter on sourceSystem= does not match a joined list.
const getSourceSystems = (pendingMessages) => {
  const sourceSystems = new Set(
    pendingMessages
      .map(entry => sanitizeSourceSystem(entry?.payload?.metadata?.service))
      .filter(Boolean)
  )
  return sourceSystems.size ? [...sourceSystems].join(',') : undefined
}

const publishErrorLogMessage = 'Error publishing document upload batch'

const getEntryId = (entry) => entry?.payload?.file?.fileId || entry?.messageId

// Measured on the string publishBatch sends as the SNS Message.
const serialisedBytes = (message) => Buffer.byteLength(JSON.stringify(message), 'utf8')

const failEntriesFromError = (entries, err) => entries.map(entry => ({
  Id: getEntryId(entry),
  Code: err.constructor?.name ?? err.name ?? 'PublishError',
  Message: err.message
}))

// Only byte counts go into the Failed entry and the log line. The message
// itself holds the CRN and user free text.
const failOversizedMessage = (bytes, entry) => {
  const entryId = getEntryId(entry)

  runWithCorrelationId(entry?.payload?.messaging?.correlationId, () => logger.warn({
    event: {
      type: 'outbox_message_too_large',
      action: 'size_check',
      outcome: 'failure',
      reference: entry?._id?.toString()
    }
  }, `Outbox message exceeds SNS size limit; entryId=${entryId}; bytes=${bytes}; limit=${MAX_SNS_MESSAGE_BYTES}`))

  return {
    Id: entryId,
    Code: MESSAGE_TOO_LARGE_CODE,
    Message: `message_exceeds_sns_limit bytes=${bytes} limit=${MAX_SNS_MESSAGE_BYTES}`
  }
}

// Logs the entry count and source systems only. The request can hold entries from
// more than one journey, so the line has no correlation id.
const logBatchTooLong = (entries) => {
  logger.warn({
    event: {
      type: 'outbox_batch_too_long',
      action: 'publish_batch',
      outcome: 'failure',
      reason: 'sns_batch_request_too_long'
    },
    tenant: { message: toTenantMessage({ sourceSystems: getSourceSystems(entries) }) }
  }, `SNS rejected a publish batch as too long; resending one entry per call; entries=${entries.length}`)
}

const publishOnePerCall = async (messages, entryByMessage) => {
  const results = await Promise.all(messages.map(message => publishRequest([message], entryByMessage)))
  return {
    Successful: results.flatMap(result => result.Successful),
    Failed: results.flatMap(result => result.Failed)
  }
}

const publishRequest = async (messages, entryByMessage) => {
  try {
    const response = await publishBatch(snsClient, snsTopic, messages)
    return { Successful: response.Successful ?? [], Failed: response.Failed ?? [] }
  } catch (err) {
    const entries = messages.map(message => entryByMessage.get(message))

    // Each message is within the limit, but together they can exceed what SNS
    // accepts for one request. Resend them one per call in the same claim, so
    // only an entry rejected on its own fails. Any other error fails them all.
    if (err instanceof BatchRequestTooLongException && messages.length > 1) {
      logBatchTooLong(entries)
      return publishOnePerCall(messages, entryByMessage)
    }

    logger.error({
      err,
      tenant: { message: toTenantMessage({ sourceSystems: getSourceSystems(entries) }) }
    }, publishErrorLogMessage)
    return { Successful: [], Failed: failEntriesFromError(entries, err) }
  }
}

/**
 * Publishes claimed outbox entries to SNS. A message over the size limit is
 * failed without being sent, so it cannot make SNS reject the request that
 * carries the other entries.
 *
 * @param {object[]} pendingMessages claimed outbox entries
 * @returns {Promise<{ Successful: object[], Failed: object[] }>}
 */
const publishDocumentUploadMessageBatch = async (pendingMessages) => {
  let messages
  try {
    messages = buildDocumentUploadMessageBatch(pendingMessages)
  } catch (err) {
    logger.error({
      err,
      tenant: { message: toTenantMessage({ sourceSystems: getSourceSystems(pendingMessages) }) }
    }, publishErrorLogMessage)
    return { Successful: [], Failed: failEntriesFromError(pendingMessages, err) }
  }

  const entryByMessage = new Map(messages.map((message, index) => [message, pendingMessages[index]]))
  const withinLimit = []
  const oversizedFailures = []

  for (const message of messages) {
    const bytes = serialisedBytes(message)
    if (bytes > MAX_SNS_MESSAGE_BYTES) {
      oversizedFailures.push(failOversizedMessage(bytes, entryByMessage.get(message)))
    } else {
      withinLimit.push(message)
    }
  }

  const published = withinLimit.length > 0
    ? await publishRequest(withinLimit, entryByMessage)
    : { Successful: [], Failed: [] }

  return {
    Successful: published.Successful,
    Failed: [...oversizedFailures, ...published.Failed]
  }
}

export { publishDocumentUploadMessageBatch }
