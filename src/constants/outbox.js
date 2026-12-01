export const PENDING = 'PENDING'
export const PROCESSING = 'PROCESSING'
export const SENT = 'SENT'
export const PERMANENT_FAILURE = 'PERMANENT_FAILURE'
export const BATCH_SIZE = 10

// Largest serialised message the publisher sends, 240 KiB. SNS accepts 256 KiB for one
// message and for a whole PublishBatch request unless the topic's MaximumMessageSize
// is raised, and this topic does not raise it (cdp-tenant-config). See
// https://docs.aws.amazon.com/sns/latest/dg/large-message-payloads.html
// 16 KiB is kept back for anything SNS counts that JSON.stringify does not.
// A message within the field limits is under 4 KB.
export const MAX_SNS_MESSAGE_BYTES = 245760

// Code on the Failed entry for a message too large to send to SNS.
export const MESSAGE_TOO_LARGE_CODE = 'OutboxMessageTooLarge'

// Outcome of a single delivery attempt. Never persisted; the resulting status
// is derived in buildClaimedFailurePipeline from the attempt count.
export const DELIVERY_OUTCOME = Object.freeze({
  SUCCEEDED: 'SUCCEEDED',
  FAILED: 'FAILED'
})
