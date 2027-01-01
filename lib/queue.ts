import { inferenceEndpoint } from './specialist'
import { siteOrigin } from './site-origin'
import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs'
import { awsClientOptions, localAwsProfile } from './storage'

export const queueEnabled = () => !!process.env.REVIEW_QUEUE_URL?.trim()
export const localReviewEnabled = () =>
  !queueEnabled() &&
  !!process.env.OPENAI_API_KEY?.trim() &&
  !!localAwsProfile(siteOrigin() ?? undefined, 'loopback')

// Switch on only after the v2 consumer and its permissions are deployed.
export const recoveryEnabled = () => process.env.TRANSCRIPTION_V2 === '1'
export const specialistEnabled = () =>
  recoveryEnabled() &&
  (queueEnabled()
    ? process.env.PIANO_SPECIALIST === '1'
    : !!(localAwsProfile(siteOrigin() ?? undefined, 'loopback') && inferenceEndpoint()))
export const coverEnabled = () => specialistEnabled() && process.env.PIANO_COVER === '1'
let client: SQSClient | undefined
export async function enqueueReview(owner: string, job: string, v2 = false) {
  const QueueUrl = process.env.REVIEW_QUEUE_URL?.trim()
  if (!QueueUrl) throw new Error('Review queue unavailable')
  client ??= new SQSClient(awsClientOptions())
  await client.send(
    new SendMessageCommand({
      QueueUrl,
      MessageBody: JSON.stringify({ owner, job, version: v2 ? 2 : undefined }),
    }),
  )
}
