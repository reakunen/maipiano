import { siteOrigin } from './site-origin'
import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs'
import { awsClientOptions, localAwsProfile } from './storage'

export const queueEnabled = () => !!process.env.REVIEW_QUEUE_URL?.trim()
export const localReviewEnabled = () =>
  !queueEnabled() &&
  !!process.env.OPENAI_API_KEY?.trim() &&
  !!localAwsProfile(siteOrigin() ?? undefined, 'loopback')

let client: SQSClient | undefined
export async function enqueueReview(owner: string, job: string) {
  const QueueUrl = process.env.REVIEW_QUEUE_URL?.trim()
  if (!QueueUrl) throw new Error('Review queue unavailable')
  client ??= new SQSClient(awsClientOptions())
  await client.send(
    new SendMessageCommand({
      QueueUrl,
      MessageBody: JSON.stringify({ owner, job }),
    }),
  )
}
