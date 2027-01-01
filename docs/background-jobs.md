# Background notation review

**Decision** — Use direct S3 uploads, a standard SQS queue and one Lambda worker in `us-west-2`. The [SAM template](../infra/background.yaml) describes the deployment. Adding these files to the repository creates no cloud resources.

The browser saves a [Basic Pitch draft](../lib/transcribe.ts). When GPT is configured, [GPT-6.3 Astra](../lib/openai-notation.ts) transcribes the selected audio with the draft as a guide. The worker validates the full note sequence, staff assignments, tempo, pickup, meter and key. Both the initial save and a successful transcription archive a complete PDF, MusicXML and MP3 revision in private S3. A failed job leaves the local score playable. The server verifies paid access before queueing.

[Configuration](../lib/queue.ts) selects the transcription path. Set `REVIEW_QUEUE_URL` to enable queued transcription. Without it, only loopback development sites can run the worker through Next.js `after()`. The local GPT path needs `OPENAI_API_KEY`. A zero monthly budget disables GPT. The deployed web server needs no OpenAI key in queue mode.

## Why the audio takes a separate path

A two-minute MP3 becomes 5,292,000 bytes of mono 16-bit PCM at 22,050 Hz. This exceeds the default [Vercel Function request limit](https://vercel.com/docs/functions/limitations#request-body-size) of 4.5 MB. Increasing the request timeout cannot fix HTTP 413. Direct S3 upload keeps the audio out of Next.js. Even the app's five-minute maximum takes about 17.6 MB as base64, within [Astra's limits](https://developers.openai.com/api/docs/guides/audio-understanding#formats-and-limits) of 20 minutes per clip, 50 MiB per inline URL and 64 MiB decoded per request.

An eight-minute **processing time** is a design example. It fits the [worker's](../worker/review.ts) ten-minute OpenAI deadline and 12-minute Lambda timeout. Users need to keep the tab open through local detection, upload and enqueueing. Once the job is queued, they can leave and return to My Library.

[Vercel Workflows](https://vercel.com/docs/workflows/pricing) can checkpoint steps and wait indefinitely, but an individual step inherits its function timeout. [Temporal](https://docs.temporal.io/workers) adds a workflow service and worker processes. A single AWS queue reuses our private bucket and gives this one bounded task a retry policy. Consider a container worker if processing outgrows [Lambda's timeout](https://docs.aws.amazon.com/lambda/latest/dg/configuration-timeout.html).

## Default queue contract

1. Save the local score first. Require the verified Firebase session before sending authorized audio. Check the origin on mutations. Derive the library owner server-side and verify ownership of the score on each request.
2. Use [`POST /api/notation`](../app/api/notation/route.ts) with `prepare` to attach a unique job ID to the saved revision. Upload directly to `app/reviews/<owner>/<job-id>/audio.pcm` using a five-minute PUT URL signed for the exact length, PCM type and no overwrite. The `submit` action checks the object and returns HTTP 202 after enqueueing. SQS carries only the opaque owner hash and job ID.
3. [SQS can deliver duplicates](https://docs.aws.amazon.com/lambda/latest/dg/with-sqs.html). Use a versioned DynamoDB transaction on the library entry to claim the saved revision before reserving budget and calling OpenAI. Retry safe storage operations. If a worker dies after submission, keep the reservation and avoid automatically resubmitting an uncertain paid call. An interrupted review may therefore need manual follow-up.
4. Validate the reply and update only the claimed revision. Discard late results after edits or deletion. [Library status](../lib/collection.ts) moves from queued to processing to hybrid or unavailable. Queued jobs become unavailable after six hours and processing jobs after 15 minutes. Delete temporary PCM on completion or failure. The original file stays in the browser. Previously archived recordings remain available.

## Optional version 2 jobs

The new consumer still reads existing jobs. Roll out the worker before enabling the specialist flags. New messages add `version: 2` so a previous strict consumer rejects the message instead of treating specialist audio as a whole-recording GPT request. DynamoDB holds route, channel count, exact byte size, whether GPT is requested and billing environment on the job. A job without a browser score also includes the requested settings. These are private and excluded from the summary API. The worker requires read access to order rows and conditional writes to membership slots for recovery.

For the private AWS path, deploy [the inference stack](../inference/README.md#private-aws-runtime) first. Supply its `ModelArn` as the background stack's `PianoModelArn`. The model can read only its pinned runtime archive and temporary review PCM from the app bucket. It has no access to user records or exports. The review function receives invoke permission scoped to that model ARN. Selections longer than 30 seconds are processed in up to three parallel invocations at a time. Each reads a range of at most 30 seconds with one second of context on either side of an internal boundary. The worker merges events by onset on the original timeline. All sections share a 550-second deadline with no automatic SDK retries. The model has a 540-second timeout. The worker still has 720 seconds including any optional 90-second GPT review and publication.

The optional `cover` route reuses the same version 2 job. Keep `PIANO_COVER` unset until the [evaluation gates](arrangement-training.md#piano-cover-pilot) are met. Update the model runtime and handler first, then the queue consumer, then the website. The site requires both existing specialist switches and `PIANO_COVER=1` to accept new queued cover requests. The worker logs the model version, pass, outcome and fallback count or reason under `MAIPIANO_COVER`. It makes no GPT request. Disable the cover flag on the site first and drain accepted jobs before reverting either worker.

For the alternative HTTPS path, the optional SAM parameters `PianoInferenceUrl` and `PianoTokenSecretArn` configure the worker only. The secret must resolve to the same random token as the service, at least 32 characters long. Use an authenticated, network-restricted HTTPS origin able to receive at least 53 MB. The [reference server](../inference/README.md) binds to loopback. Hosting it, providing TLS and verifying capacity are separate deployment tasks. The Lambda invocation waits up to 240 seconds for inference and 90 seconds for passage review. The OpenAI reservation covers only the review. Set a separate compute limit before serving traffic.

The same S3 retention and cleanup rules apply to 44.1 kHz signed PCM for specialists and 22.05 kHz mono PCM for GPT alone. No stems are persisted. If no valid local score exists the entry remains pending until the worker publishes a complete revision. Failure exposes a retry message. There is no automatic repeat of a paid provider request. To roll back, turn off all pilot web flags first and drain all version 2 messages before reverting the consumer.

## Credit alerts

When the API returns HTTP 429 with code `credit_balance_exhausted` or `insufficient_quota`, the worker emits `MAIPIANO_OPENAI_CREDITS_EXHAUSTED` before releasing its budget reservation. Ordinary rate limits, app budget limits and timeouts do not emit the marker. The worker still saves the browser result and cleans up the temporary audio.

The stack counts this marker in `OpenAICreditFailures` under `MaiPiano/<stack-name>`. A single occurrence in a one-minute period triggers the alarm. SNS sends one notification per transition into ALARM, grouping consecutive failures. Missing data is treated as non-breaching. After a quiet interval the alarm can fire again. It does not check account balances or alert retroactively.

Subscribe the operator's email to the topic in the stack's `CreditAlertsArn` output in us-west-2. Keep the address out of the repository. Confirm the email from AWS Notifications and verify the SNS subscription is confirmed. Check CloudWatch alarm history for delivery to SNS and the API project's billing page for available funds. Verify recovery with one authorized recording.

Run `npm run test:worker` for positive and negative cases. To verify the filter without sending any notifications or calling OpenAI, use `aws --profile maipiano --region us-west-2 logs test-metric-filter --filter-pattern '"MAIPIANO_OPENAI_CREDITS_EXHAUSTED"' --log-event-messages 'WARN MAIPIANO_OPENAI_CREDITS_EXHAUSTED' 'rate_limit_exceeded'`. Only the first line should match.

## Deployment checklist

1. Provision the [records table](backend.md) first. Keep the existing S3 bucket private. Check [CORS](../infra/cors.json) for the exact browser origin. Add a [lifecycle rule](https://docs.aws.amazon.com/AmazonS3/latest/userguide/lifecycle-expire-general-considerations.html) scoped to `app/reviews/` that expires objects after one day, including noncurrent versions if versioning is enabled. Expiry is asynchronous. Preserve existing rules and all permanent library objects.
2. Store the API key as a plain SecretString in Secrets Manager. The deployment role needs access to resolve it. Restrict access to Lambda configuration and update the function configuration after [secret rotation](https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/dynamic-references-secretsmanager.html). The worker uses `store: false`. [OpenAI abuse-monitoring retention](https://developers.openai.com/api/docs/guides/your-data) can still apply.
3. From the repository root, run `npm run test:worker` to build and test the Lambda bundle. Deploy the entire `dist/background/` directory including `index.mjs` and `data.trie`. Update IAM permissions for export creation and cleanup with the worker. When ready to deploy, use [SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/sam-cli-command-reference-sam-deploy.html) with `sam deploy --guided --template-file infra/background.yaml --region us-west-2 --profile maipiano --capabilities CAPABILITY_IAM`. Supply `PrivateBucket`, `OpenAISecretArn` and `MonthlyBudgetUsd`. Match the web budget.
4. Set server-only `REVIEW_QUEUE_URL` to the stack's `ReviewQueueUrl`. Verify the [web role](../infra/runtime-policy.json) has `s3:PutObject`, `s3:GetObject` and `s3:DeleteObject` for `app/reviews/*/*/audio.pcm`. Add this [queue permission](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-api-permissions-reference.html), replacing the placeholder with the exact `ReviewQueueArn` output.

   ```json
   { "Effect": "Allow", "Action": "sqs:SendMessage", "Resource": "<ReviewQueueArn>" }
   ```

5. Test with authorized audio in staging. Close the tab after enqueueing, replay a duplicate message and edit the score mid-review. Verify one paid attempt at most, preserved edits and PCM cleanup. Monitor queue age and alert on visible dead letters. The [event mapping](https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-configure.html) processes one message per invocation, up to two at once, with 72 minutes of visibility and redrive after five receives. Retention is one day for the main queue and 14 days for dead letters and logs. Keep private audio, signed URLs and tokens out of logs.
