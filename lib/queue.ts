import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs'
import { localAwsProfile } from './storage'

export const queueEnabled = () => !!process.env.REVIEW_QUEUE_URL?.trim()
export const localReviewEnabled = () =>
  !queueEnabled() &&
  !!process.env.OPENAI_API_KEY?.trim() &&
  !!localAwsProfile(process.env.STORE_ORIGIN, 'loopback')

let client: SQSClient | undefined
export async function enqueueReview(owner: string, job: string) {
  const QueueUrl = process.env.REVIEW_QUEUE_URL?.trim()
  if (!QueueUrl) throw new Error('Review queue unavailable')
  client ??= new SQSClient({
    region: process.env.AWS_REGION,
    profile: localAwsProfile(process.env.STORE_ORIGIN, process.env.MAIPIANO_AWS_PROFILE),
  })
  await client.send(
    new SendMessageCommand({
      QueueUrl,
      MessageBody: JSON.stringify({ owner, job }),
    }),
  )
}
