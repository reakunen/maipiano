# Activate the MaiPiano backend

The catalog runs locally as a public demo without a vendor account. Audio transcription requires configured sign-in, private storage and Stripe Checkout. Complete the steps below to connect your project. Use separate test and production credentials. Keep all keys in the ignored `.env.local` file or the host’s secret settings. Never put them in client code, a screenshot, a commit, or a chat.

## 1. Configure DynamoDB and private S3 storage

Provision the [records table](../infra/records.yaml) in the same AWS account and region as the private bucket. Set `S3_BUCKET` in the shell before running this command.

```sh
aws --profile maipiano --region us-west-2 cloudformation deploy --stack-name maipiano-records --template-file infra/records.yaml --parameter-overrides PrivateBucket="$S3_BUCKET"
```

The default table name is the bucket name followed by `-records`. Update the account, bucket and table ARNs in the runtime policy for a separate environment. Use a separate bucket and table for development. Keep the worker and web server on the same table. The app uses GetItem, Query and transactional writes. The worker can access only library, score and budget partitions. The migration uses the operator profile, never the runtime roles.

### Legacy S3 import

For a store still using S3 JSON, run `node --env-file=.env.local --import tsx scripts/migrate-records.mjs inspect` with a loopback origin and local profile. Drain the queue, pause processing and stop legacy writes before the final copy. Replace `inspect` with `import` and then `verify`. Compare source digests. The importer refuses differing destination records and never deletes objects. It checks account mapping, orders, score data, revisions, media references, favorites and budget. Resolve any mismatch before proceeding.

Create an on-demand DynamoDB backup and check its status. Deploy both the web and worker policies and code, check the store health probe, catalog counts and queue, and confirm the old roles can no longer write JSON. Only remove verified legacy metadata with conditional deletes matching the source ETags. Never empty the bucket. Before writes resume, a rollback can use the original objects and both previous deployments. After cutover, recover into a separate table and reconcile subsequent writes before switching. An old web build alone cannot read new records.

### AWS configuration

The local setup uses bucket `maipiano-private-ddcc5b67a9e4b0` in `us-west-2`. It has all four public-access blocks, ACLs disabled, SSE-S3 encryption and a bucket policy requiring HTTPS. The [CORS rules](../infra/cors.json) allow browser uploads from the local app and maipiano.com. Add the exact deployed origin if it differs.

Use Node 24 and the values in [.env.example](../.env.example). Keep the generated `SESSION_SECRET` stable and private. A new installation can generate one with `openssl rand -hex 48`. Rotating this value signs everyone out. Set `S3_BUCKET`, `AWS_REGION` and `STORE_ORIGIN`. Set `STORE_ORIGIN=https://www.maipiano.com` in production. The local origin is `http://localhost:3000`. If a loopback value is copied to Vercel, the app uses the canonical HTTPS site in production and disables account access in previews. Confirm `firebase.signInOrigin` at `/api/store` after deployment. Cookies and origin checks distinguish 127.0.0.1 from localhost.

Both `npm run dev` and `npm start` read `MAIPIANO_AWS_PROFILE=maipiano` when the configured origin is HTTP on localhost or 127.0.0.1. Check the identity with `aws sts get-caller-identity --profile maipiano`. If the temporary session expires, run `aws login --profile maipiano` and complete the AWS browser sign-in. Firebase sign-in requires DynamoDB to register the session and resolve library ownership. The original local login was a temporary AWS root session. [AWS recommends limiting root use](https://docs.aws.amazon.com/IAM/latest/UserGuide/root-user-best-practices.html). Switch the profile to a limited principal for routine development. Attach [the application IAM policy](../infra/runtime-policy.json) to a dedicated IAM role. Other AWS runtimes use the standard AWS SDK credential chain. Give it a workload role, keep CLI login files off the server and leave `MAIPIANO_AWS_PROFILE` unset. No AWS secret is needed in the browser. Use a separate development bucket before accepting live purchases and update the policy ARNs for that bucket.

### Vercel production

Enable Web Analytics on the Vercel project serving www.maipiano.com before deploying the analytics integration. The root layout mounts it only when `VERCEL_ENV=production`. Check page views in the project's Analytics tab after deployment.

Keep Google’s Search Console verification HTML file in `public/` so Google can recheck the URL-prefix property for `https://www.maipiano.com/`. After deployment, check that `/robots.txt` points to `/sitemap.xml` and that the sitemap contains only public pages. Keep the 96 px PNG in `app/icon1.png` and the multi-size `app/favicon.ico` in sync with `app/icon.svg`. Run `npm run test:routes` against the local demo to validate favicons, canonical links and indexing rules.

Configure [Vercel OIDC for AWS](https://vercel.com/docs/oidc/aws) with the team issuer. Limit the IAM trust policy to the exact team audience and the production subject for the project serving the canonical domain. Set `MAIPIANO_AWS_ROLE_ARN` on that project in Production only and redeploy. The web process exchanges its deployment identity for temporary credentials in `us-west-2`. The storage policy covers DynamoDB and S3. Grant queue access separately when deploying [background review](background-jobs.md).

The production project serving `www.maipiano.com` is `maipiano-5rrr`. Its production environment uses the `MaiPianoVercelProduction` role. The trust policy requires the team issuer, team audience and exact production project subject. Keep the role variable off previews.

After deployment, run `curl --head https://www.maipiano.com/api/store`. HTTP 204 confirms account configuration and access to S3 and DynamoDB. HTTP 503 indicates incomplete configuration or failed storage access. The result can take 30 seconds to refresh. A successful anonymous `GET /api/store` response confirms configuration only. A full sign-in must register the device in DynamoDB and reopen My Library. If `/auth/login` returns 503, check the server log for `MaiPiano sign-in failed`. The `register-device` stage uses DynamoDB. Confirm role trust, the production variable, bucket name and policy. The other stages cover Firebase verification and opening or saving the sealed cookie. Keep raw provider errors and credentials out of logs.

Check a hard reload on Home, Browse, My Library and Favorites with a signed-in test account. The first HTML response should show the saved avatar. The account test checks all four routes, delays `/api/store` during a reload and verifies that regular sign-out leaves a second device signed in. It also checks that changing the password revokes the other session and removes its avatar. Signed-out requests should render **Sign in** immediately.

### Optional video tools

Install FFmpeg and ffprobe on the operator machine. Create a Python environment outside the repository and install the pinned yt-dlp package with its [JavaScript dependencies](https://github.com/yt-dlp/yt-dlp/wiki/EJS). Local extraction never calls AWS.

```sh
python3 -m venv "$HOME/.venvs/maipiano-video"
source "$HOME/.venvs/maipiano-video/bin/activate"
python -m pip install -r scripts/requirements-youtube.txt
```

#### Extract audio from one authorized YouTube video

From the repository root with Node 24 and the project's npm dependencies installed, set `VIDEO_LINK` to a completed video. The command finds `yt-dlp` on your PATH or in the environment above.

```sh
npm run extract-audio -- "$VIDEO_LINK"
```

The command saves the full recording to `output/youtube-audio/<video-id>.mp3` at 320 kbps, 44.1 kHz stereo with available metadata. It ignores shared timestamps and playlists, skips live streams and refuses to overwrite an existing file. It does not link a recording to an account. Run `node --import tsx --test tests/youtube-audio.test.mjs` for offline command checks with a stub downloader.

#### Link a recording for one account

To extract audio from an authorized local original or YouTube Studio export, use the Python environment above.

```sh
python scripts/extract-youtube.py "$INPUT_VIDEO" --output "$OUTPUT_MP3"
```

To link a recording for reuse on `/transcribe` and `/mp3-converter`, use the YouTube link or its exact 11-character video ID and the verified owner's stable 64-character MaiPiano library ID. Verify the destination with the account owner before importing. Never use an email address or Firebase UID as the owner. The importer uses AWS profile `maipiano` and region `us-west-2`. It refuses to overwrite existing recordings.

```sh
python scripts/extract-youtube.py "$INPUT_VIDEO" --owner "$OWNER_ID" --video="$VIDEO_LINK" --bucket "$S3_BUCKET"
```

Use MP4, WebM, MOV, MKV or M4V up to 100 MiB and ten minutes. By default only the extracted MP3 goes to S3. Its key is `app/users/<owner>/audio/youtube/<sha256-of-video-id>.mp3`. To unlink, remove that one object after confirming the owner and reference. There is no automatic retention expiry.

#### Publish an authorized recording for all visitors

Only use this command when MaiPiano has permission for anyone to download and transcribe the recording. Verify the original and the exact video ID first. The source video stays local. The extracted MP3 becomes downloadable through the website by anyone with the link, including signed-out visitors.

```sh
python scripts/extract-youtube.py "$INPUT_VIDEO" --publish-for-download --video="$VIDEO_LINK" --bucket "$S3_BUCKET"
```

The private bucket stores these files at `app/users/catalog/audio/youtube/<sha256-of-video-id>.mp3`. The reserved catalog name is outside all private owner IDs. The website reads the signed-in owner's import first and then the catalog. To stop future downloads, remove only the intended catalog object. This cannot revoke earlier downloads.

#### Use browser conversion with an original video

Add `--original-video` to either import command to store an original MP4, WebM or MOV with mono or stereo audio instead of preparing an MP3. The operator tool checks the file using ffprobe. This private example links a video to one account.

```sh
python scripts/extract-youtube.py "$INPUT_VIDEO" --original-video --owner "$OWNER_ID" --video="$VIDEO_LINK" --bucket "$S3_BUCKET"
```

**Combining `--original-video` with `--publish-for-download` makes the entire original, including the picture and metadata, accessible to anyone with that link.** Use the default audio-only mode if only the audio can be shared. Never publish a private import.

The key ends in `.video` for originals. For each scope an existing `.mp3` takes precedence. Check both extensions when unlinking a recording. The client decodes the source with Web Audio and creates the MP3 in a browser worker. Browser codec support varies. No server converter or YouTube credentials are required.

Both pages send `POST /api/download` with a JSON `url` field on the configured `STORE_ORIGIN`. The link identifies the imported recording in S3. A request without `x-piano-user` reads only published media. A request with that header requires a matching verified session. A successful response streams the original media as an attachment. A 404 means no accessible recording was found. Check the import, video ID and scope before retrying. A 401 requires signing in again, and a 403 indicates an origin mismatch.

On either page, paste a supported link and optionally trim it. **Convert to MP3** encodes the selection from a linked recording. In the converter, **Use a file from this device** skips the lookup and applies the selected times to a local audio or video file. This becomes the primary action after a 404. The standalone command does not publish its output. **Transcribe audio** still reports an unavailable recording before sign-in and checks sign-in and purchase status before processing. Signed-in users can opt into GPT when available.

## 2. Firebase Authentication

The Firebase project is `maipiano-3896b` and the registered web app is `maipiano.com`. The app uses [Google sign-in with Firebase](https://firebase.google.com/docs/auth/web/google-signin). It also supports [email and password](https://firebase.google.com/docs/auth/web/password-auth) with verified inbox ownership. DynamoDB holds library data and orders. S3 holds private audio and exports.

- Use [Firebase CLI](https://firebase.google.com/docs/cli) 16 or newer. Install with `npm install -g firebase-tools`, then run `firebase login` and `firebase apps:list WEB` from the project root. The local CLI is installed at `~/.local/bin/firebase`.
- For a fresh setup, run `firebase apps:sdkconfig WEB 1:644238691722:web:ffc515ee400d2c16028c73`. Put the public Web SDK values `projectId`, `apiKey` and `appId` into `FIREBASE_PROJECT_ID`, `FIREBASE_WEB_API_KEY` and `FIREBASE_APP_ID` in `.env.local`. Keep `SESSION_SECRET` private. This flow requires no downloaded service account key or Google client secret.
- In [Google Cloud Credentials](https://console.cloud.google.com/apis/credentials?project=maipiano-3896b), restrict the web key to `identitytoolkit.googleapis.com`, `securetoken.googleapis.com`, `firebase.googleapis.com` and `logging.googleapis.com`. These cover [Firebase Authentication and shared services](https://firebase.google.com/docs/projects/api-keys). The server uses the same key for account lookups and token renewal, so browser-only referrer rules would block those calls.
- Verify Google and Email/Password in [Sign-in providers](https://console.firebase.google.com/project/maipiano-3896b/authentication/providers). Use `localhost` for local development. Browser storage is separate for `127.0.0.1`. Before deploying, add the hostname you control under [Authentication settings](https://console.firebase.google.com/project/maipiano-3896b/authentication/settings), update `STORE_ORIGIN` to the full HTTPS origin and verify S3 CORS.
- The browser SDK uses in-memory persistence. Passwords go to Firebase through its SDK. The same-origin login route [verifies the Firebase ID token](https://firebase.google.com/docs/auth/admin/verify-id-tokens) and requires a verified address and a recent Google or password login. The app clears the temporary SDK session after exchanging it for a sealed HttpOnly cookie. The encrypted session contains the Firebase tokens and device ID. Long sessions span multiple HttpOnly cookies. Forward all Cookie and Set-Cookie headers through the host. Keep cookies, tokens and authentication request bodies out of logs.
- The server checks active device membership and the [Firebase account status](https://firebase.google.com/docs/reference/rest/auth) for authenticated requests. It can renew the ID token during the seven-day device session. Up to 20 active sessions are retained per account. A new session replaces the oldest at that limit. Changing a password signs out all active MaiPiano sessions. Login cookies issued before these checks require a fresh sign-in.
- Firebase hosts the email verification, address change and password reset pages. Configure sender branding and templates in Authentication before launch. The account menu supports avatar selection, display names, appearance and sign-out on this device. Password accounts can change passwords. Password-only accounts can change email after verification. Google manages its own email address. Library ownership follows the stable [identity mapping](architecture.md).
- The [Firebase MCP server](https://firebase.google.com/docs/ai-assistance/mcp-server) is registered in Codex as `firebase-maipiano`. Check it with `codex mcp get firebase-maipiano`. It uses the CLI login and exposes only project information, app listing and SDK configuration. Start a new Codex session to load it.

Sign in and save a favorite. Open your account, select the pencil on your avatar, choose a different cat and select **Save avatar**. Check the same avatar appears in the header after signing in on a second device. After configuring Stripe in step 4, upload a short piano recording, choose **One instrument**, review the selection and complete sandbox checkout. Generation should start automatically. Sign in with the same account in another browser and verify the score and all three exports. Sign in with a different account to verify isolation. Existing guest scores and favorites can be copied from **Your account**. Guest files remain on that browser.

## 3. Enable optional OpenAI audio review

**Production requires [AWS SQS and Lambda](background-jobs.md) for GPT.** Configure temporary S3 retention and sender permissions. Run `npm run build:worker` and deploy the updated worker before enabling `REVIEW_QUEUE_URL` on the web app. The worker uses its own server-side secret. A deployment without a queue keeps local transcription available.

**Local development without a queue** uses Next.js `after()` and the same private S3 upload path. Configure [bucket CORS](../infra/cors.json) for the exact development origin and expire temporary review objects.

1. Set `OPENAI_API_KEY` in the server’s ignored `.env.local` or secret settings using a [project key](https://platform.openai.com/api-keys) with Responses API access to `gpt-6.3-astra`. Restart Next.js. Keep the key server-only. Without it, the local transcription and PDF flow remains available.
2. Sign in, select an authorized solo piano recording, choose **One instrument** and leave **In browser** selected if methods are available. Check **Send audio to OpenAI for GPT piano transcription**. This is off by default. Choose **Create sheet music** and complete sandbox checkout. Confirm automatic navigation to `/transcribe/generating`. Keep the tab open until the page confirms it is safe to close. If you stay on the generation page, verify that the finished score automatically opens at `/library/[id]` with a Saved indicator, playback, downloads and read-only settings. Repeat with OpenAI unchecked. Uploading the identical file again should open that same reader without a second checkout. Verify that **Edit MusicXML** creates a separate copy.
3. The browser uploads just the selected 22,050 Hz mono 16-bit PCM directly to private S3. The worker sends [inline audio](https://developers.openai.com/api/docs/guides/audio-understanding) with detector hints and requests [structured output](https://developers.openai.com/api/docs/guides/structured-outputs) with `store: false`. Review [OpenAI data controls](https://developers.openai.com/api/docs/guides/your-data) and [pricing](https://developers.openai.com/api/docs/pricing) before enabling this for customers. Never log the body. The original file is not archived in My Library.
4. `OPENAI_MONTHLY_BUDGET_USD` defaults to $90 per UTC calendar month for all MaiPiano reviews sharing the table. Values above $100 are capped. Set 0 to disable. The [runtime policy](../infra/runtime-policy.json) needs DynamoDB GetItem and PutItem for the monthly `budget#YYYY-MM` counter. A missing permission, storage outage or exhausted budget stops the remote request. Per-account throttling also limits each Node process to five attempts in ten minutes.
5. Each call reserves about $0.11–$2.42 based on the [standard short-context rates](https://developers.openai.com/api/docs/pricing#audio-understanding). Budget for 2,048 input tokens plus audio and detector hints, and up to 2,048 output tokens plus 160 per second of selected audio. This is an estimate. Recheck the rates and actual usage before rollout. Other clients and past requests are outside this counter.
6. On `credit_balance_exhausted`, check [credit grants](https://platform.openai.com/settings/organization/billing/credit-grants) for the organization that owns the key. A spending limit does not supply credits. The worker avoids retrying uncertain paid calls. Timeouts, rejections and invalid results preserve the Basic Pitch score.

For deployed workers, [configure and confirm SNS email delivery](background-jobs.md#credit-alerts) to receive CloudWatch notifications for OpenAI credit and quota rejections. Test the worker and filter separately from the email subscription.

### Optional score-ready email

Delivery is off by default. In Amazon SES in us-west-2, [verify the maipiano.com domain](https://docs.aws.amazon.com/ses/latest/dg/creating-identities.html) and set up DKIM, bounce and complaint handling. [Request production access](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html) for transactional messages. The sender is `scores@maipiano.com`. Grant the web role and worker the limited `ses:SendEmail` permission shown in [the runtime policy](../infra/runtime-policy.json) and [the worker stack](../infra/background.yaml).

Deploy the worker with `ScoreReadyEmails=1` before setting `SCORE_READY_EMAILS=1` on Vercel production. Only the canonical site with live Stripe billing can schedule notifications. Disable both switches to stop delivery. Look for `MAIPIANO_SCORE_EMAIL_FAILED` in web or worker logs. The application intentionally avoids retrying ambiguous sends. Run `node --import tsx --test tests/score-email.test.mjs` for local message, duplicate delivery and failure checks with simulated storage and delivery. No live recipient is needed.

### Optional piano service pilot

Follow the [local service and benchmark instructions](../inference/README.md). Use a sandbox first. Keep both web switches off until the new worker, IAM changes and service are ready. For a local web test, enable `TRANSCRIPTION_V2=1` and set the inference URL and server-side token in the Next environment. Choose **One instrument** and **Solo piano**, or **Multiple instruments** and select the arrangement or isolation option. Leave the OpenAI checkbox clear to run without GPT. Browser-only processing sends no source audio.

For AWS, deploy the [private inference Lambda](../inference/README.md#private-aws-runtime) and supply its ARN to the background stack before enabling specialist requests. The web app needs neither the model ARN nor its runtime archive. For queued tests configure the [worker first](background-jobs.md#optional-version-2-jobs), then set `TRANSCRIPTION_V2=1` for recovery and `PIANO_SPECIALIST=1` for model selection in the web app. Never put the token in the browser. Run `npm run typecheck`, `npm test`, `npm run test:worker`, `npm run build`, `npm run test:accounts` and `npm run test:queue`. The integration suites use fixture responses, disable the browser detector for one paid retry and verify publication without a second checkout.

Run `node --import tsx --test tests/mix*.test.mjs` for stereo melody recovery, bass movement, chord spelling and beaming. For a listening comparison, select **Multiple instruments** and **Full song for piano** with GPT review off. Use the same authorized clip and timing offset for both versions. Compare melody and bass separately and inspect the printed rests and chord labels.

Run `node --import tsx --test tests/adaptive-level.test.mjs` for automatic playing levels, explicit overrides and revised scores. The account and queue suites cover automatic difficulty without a picker, switching transcription methods, browser fallback, recovery without local notes and plan checkout. Deploy the worker with Adaptive support before releasing the web changes.

Run `node --import tsx --test tests/mix.test.mjs` to check phrase selection, bass support, rests and fallback behavior locally. To reproduce the checked-in note duration counts, run `node --import tsx scripts/train-rhythm.mjs` from the repository root. This uses only rhythmic timing from five [public-domain catalog scores](../private/scores/README.md). The script tests simulated early releases on a sixth piece held out of training. This test measures duration recovery only. Evaluate melody, bass, timing and playability separately on authorized recordings with musician-reviewed references. Rebuild the SQS worker after changes to the counts or arrangement code.

### Arrangement quality checks

Install the pinned inference requirements before running the local service. Run `"$PY" inference/test_vocals.py`, `npm test` and `npm run test:worker`. Repackage the Python runtime and inference handler together for changes to the pitch tracker. Deploy the TypeScript worker for arrangement and optional passage-review changes. Deploying the web app alone leaves those workers unchanged.

Use an authorized multitrack mix longer than 30 seconds with a known pickup, repeated syllables and instrumental gaps. Run **Multiple instruments → Full song for piano** with OpenAI off first. The [local benchmark](../inference/README.md) uses overlapping sections. Check the raw and arranged results separately, including whether the arranger abstained. Compare vocal onsets and pitches, repeated keys, bass gaps and reach. Listen to each hand and the combined result and inspect the PDF. Repeat with a tempo change to check the fallback. Never use a manually edited score as proof of automatic quality. Keep private recordings, intermediate stems, scores and customer details outside the repository.

### Two-hand phrase model

Use Python 3.11+ in a virtual environment with curl available. The [training report](arrangement-training.md#two-hand-phrase-model) describes the scores, held-out groups, metrics and limitations. Run from the repo root.

```sh
python3 -m pip install mido==1.3.3 scikit-learn==1.8.0
python3 scripts/train-voices.py /tmp/maipiano-voices --fetch
python3 scripts/train-voices.py /tmp/maipiano-voices --write
node --import tsx scripts/benchmark-voices.mjs
node --import tsx --test tests/voice-leading.test.mjs tests/mix*.test.mjs
npm run test:worker
```

The first run downloads the reviewed manifest into an external cache and checks every hash. Omit `--fetch` for offline training. Only `--write` replaces `lib/voice-model.json`. Review benchmark results, model changes and Python/TypeScript parity fixtures before deploying the rebuilt worker. Existing scores stay unchanged.

### Left-hand model

The [source manifest](../scripts/bass-sources.tsv) pins 37 public-domain MIDI encodings from [Mutopia](https://www.mutopiaproject.org/). Look up an ID at `https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=202` by replacing 202. The training set contains 18 Burgmüller Op. 100 studies (Collection Litolff, 19th century), 10 Czerny Op. 840 studies (Schott, 1855), four Chopin études (Scholtz, Peters, 1900) and three Beethoven sonata movements (Breitkopf, 1862–65). Two Mozart movements are reserved for evaluation (K. 309, Breitkopf 1877–83 and K. 457, Breitkopf 1878 and Schirmer 1918). No uploaded clips or reference arrangements enter the training set.

To rebuild, install Python with `mido` and run `python3 scripts/train-bass.py /tmp/maipiano-bass --fetch` from the repo root. The optional download uses curl. Omit `--fetch` for a local cache of files named by Mutopia ID. Verify source metadata before updating any checksum. The script reads the lower staff only and writes aggregate counts to `lib/bass-model.json`. Run `node --import tsx --test tests/bass-phrasing.test.mjs tests/mix*.test.mjs` and `npm run test:worker`. Rebuild and deploy the worker to change future jobs.

The held-out tests mask a middle note between two known pitches, with fractional credit for ties. On 1,095 examples with multiple reachable octave choices, the learned ranker chose the written octave 67.67% of the time versus 51.96% for shortest movement. Without the pitch class, exact recovery fell to 12.31% over 1,235 examples. These symbolic tests measure the ranking rule only. Assess full arrangements separately against authorized audio.

## 4. Connect Stripe in test mode

1. The local maipiano sandbox uses a dedicated restricted `rk_test_` key with Checkout Sessions write permission. Set it as `STRIPE_SECRET_KEY`. Hosted Checkout requires no client-side key. Keep the Stripe CLI login separate from the app key.
2. Sign in using `stripe login --project-name maipiano` and confirm the maipiano sandbox in `stripe whoami --format json`. Store the local CLI signing secret from `stripe listen --project-name maipiano --print-secret` as `STRIPE_WEBHOOK_SECRET` in the ignored `.env.local`. Treat the command output as a secret. The local developer configuration already has both sandbox values.
3. Run `npm run dev` and `npm run stripe:listen` in separate terminals. The listener checks the sandbox account and signing secret before forwarding. It forwards the monthly events listed below along with `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired` and `charge.refunded`. For deployment register the five checkout and refund snapshot events on the HTTPS endpoint `/api/webhooks/stripe` and use that endpoint’s own signing secret. The CLI secret only works for CLI forwarding. Signed events can be processed independently of sign-in. Customer checkout requires a verified Firebase account.
4. Complete [a Stripe sandbox payment](https://docs.stripe.com/testing) from the app. Verify the paid entry in the account’s DynamoDB `test#` partition, access in a second browser, and revocation after a full refund. A generic CLI event does not contain a MaiPiano order ID. Use the app to create the order.
5. Before switching to live mode, use HTTPS, review the catalog and prices, configure taxes and customer support, and test your refund and dispute procedures. Use the live Stripe key and live webhook secret together. Set `STORE_DEMO=false` outside the demo. No real charges are made by the test suite.

### Optional monthly billing

1. Leave `STRIPE_MONTHLY_PRICE_ID` unset for single purchases only. In a Stripe sandbox, create one fixed recurring price of $14.99 USD every month with licensed usage, quantity one and no trial or coupons. Use its Price ID in the server environment. Grant the restricted app key access to read prices, subscriptions and invoices, create customers and create Checkout and billing portal sessions.
2. Enable the [customer portal](https://docs.stripe.com/customer-management/integrate-customer-portal) for invoices, payment method updates and end-of-period cancellation. Disable plan switching and quantity changes. Add `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid` and `invoice.payment_failed` to the existing [Stripe webhook](https://docs.stripe.com/billing/subscriptions/webhooks). A subscription refund alone does not cancel the subscription. Cancel it separately when revoking access.
3. Run `npm test` and, after building, `npm run test:accounts` and `npm run test:queue` sequentially with local fixtures. In a separate sandbox smoke test, sign in at `/pricing`, subscribe, redeem a recording, verify three remain, test payment failure and renewal, and cancel via Manage subscription. Check the saved score stays accessible. Use separate live credentials, price, webhooks and portal settings for launch. Review [Stripe Tax](https://docs.stripe.com/billing/taxes/collect-taxes) before launch. This integration does not enable automatic tax.
4. The current review estimator reserves about $2.42 for five minutes. Four maximum-length reviews reserve $9.68, leaving $5.31 before processing, billing, storage and other costs. Monitor actual invoices and fallback frequency. The default shared $90 review budget allows about 37 maximum-length reviews per UTC month across all customers, including single purchases. Revisit capacity before scaling.


## How data is handled

- My Library, the MusicXML editor and Favorites require sign-in. Legacy browser-only scores and favorites stay on the original device. Demo checkout sets a browser-only demo cookie. Clearing site data removes the demo receipt. A demo cookie never unlocks a Stripe order.
- Each account has a private `app/users/<account-hash>/` prefix. The session sets the account on every request. DynamoDB stores score summaries, favorites, full scores and legacy reference links. The web runtime needs GetObject, PutObject and DeleteObject under the account’s `exports/` prefix. Apply the updated [runtime policy](../infra/runtime-policy.json) and [worker policy](../infra/background.yaml) before rollout. Verify a PDF, MusicXML and piano MP3 under `exports/<id>/<revision>/` and the same generating owner in object metadata and the DynamoDB revision. Saving changes or completing a review replaces the previous revision. Deleting the score removes its exports.
- On Transcribe, drag the waveform handles or use the arrow keys to change the start and end by tenths of a second. Shift plus an arrow moves one second. Click the waveform to seek, play the selection and check playback stops at the end. Reset restores the full recording. Check that a replacement starts with the full range. `npm run test:flows` covers these controls. The account and queue fixtures check the selected duration reaches review and the original recording is not archived.
- After decoding, the signed-in editor saves the recording and settings in IndexedDB. Reload, close the tab and reopen Transcribe in the same browser and account within 24 hours. Confirm playback uses the selected clip, settings are restored and **Discard draft** removes it. Keep the Stripe tab open to return directly to generation with the exact checkout snapshot. After a canceled checkout, confirm that the upload settings are intact. After payment, reselecting the exact same bytes must never create another charge. Test in the same Stripe environment and Firebase account. The checkout price is set in [transcription-price.ts](../lib/transcription-price.ts).
- New transcriptions send selected audio to temporary storage only when the user chooses GPT or a specialist. Previously archived recordings can still be downloaded. Download links last 60 seconds. Treat signed URLs as sensitive. Deleting a score also deletes its recording.
- DynamoDB commits changes to individual orders and library rows using a per-partition version. Test and live purchases are separate. S3 file uploads cannot join a DynamoDB transaction. The publisher stages files, commits the revision pointer and reclaims retired or abandoned revisions.
- [Stripe fulfillment](https://docs.stripe.com/checkout/fulfillment) uses the server catalog or transcription price and a unique active order per account, piece and environment. Returning users resume an open checkout. The return route and verified webhook both check the session and apply a conditional update. Successful orders survive browser changes. Full refunds revoke future catalog downloads and transcription access for the order. Previously saved personal scores are retained. Partial refunds retain access. Downloaded files cannot be recalled. Test and live orders are separate.
- Check `/api/store` on the deployed domain before testing login. It must return HTTP 200 with `authEnabled: true`. An empty HTTP 500 with `ERR_REQUIRE_ESM` in the logs means the server failed to load. Keep Firebase Admin, jwks-rsa and jose bundled via [Next config](../next.config.ts). The account tests run the production server with Node's synchronous ESM loading disabled to reproduce the hosted constraint.
- If sign-in fails, check the authorized domains, active origin and Firebase provider settings. For missing library items, check the AWS session and table and bucket permissions. For payment failures, check both Stripe secrets and inspect failed deliveries in Stripe. Keep demo mode disabled on the live site.

### Uploads in My Library

The sheet upload flow uses the existing Firebase session, DynamoDB table and private S3 `app/users/*/exports/*` permissions. Keep the bucket private. There is no separate publishing service or Stripe checkout. Accounts can store 100 uploads each. A PDF can have up to 16 pages. PDF, JPG and PNG inputs are limited to 20 MB, and the prepared upload including metadata must fit in 4 MB. Uncompressed `.xml` and `.musicxml` files use the editor’s single piano part and five-minute limits and must fit in 4 MB. PDF and photo downloads are flattened grayscale copies. MusicXML downloads are regenerated from validated notes.

Run `npm test` to check isolation between owners and cleanup. After `npm run build`, run `npm run test:accounts` for local PDF, image and notation uploads. Verify that a guest cannot read a private link or fetch its thumbnail, that publishing requires a rights confirmation, and that a guest can find and download a published score. Unpublish and verify the same link stops working for guests. Check that free catalog PDFs such as Für Elise have no purchase prompt and that existing buyers still have access to paid files.

### Rating a transcription

No new resources or secrets are required. Run `npm run build`, then `npm run test:accounts` for the desktop and mobile form, private persistence, opt-in, withdrawal, deletion and rejected stale writes. Run `npm run test:queue` separately for queued generation. Both use local fixtures. Feedback stays on the private DynamoDB library entry.

For the offline [two-hand experiments](arrangement-training.md), run `python3 scripts/probe-texture.py` from the repository root with Python 3.10 or newer. The script trains and evaluates in memory using six bundled catalog scores. It measures each hand and simultaneous attacks with composers held out. Run `node --import tsx --test tests/performance.test.mjs tests/mix*.test.mjs` to check lead selection, held notes and hand balance in the worker code. It does not modify the worker model.

### Catalog likes

The account favorites and the corresponding per-piece counts change in a single transaction. The public endpoint queries the counts partition only.

To check locally, run `npm test` for existing favorites and competing writes. The account emulator checks that saving and removing a score in the reader updates the public count across reloads. The carousel test checks that the homepage skips the likes request. `GET /api/likes` returns only numeric totals keyed by score ID. An unconfigured demo shows zero counts. If a transaction fails, neither side changes.

## Checks

With a local demo server, run `npm run test:flows`, `npm run test:carousel`, `npm run test:routes` and `npm run test:theme`. Verify that the local PDF.js worker renders three pages on `/scores/fur-elise` and both pages on `/scores/gymnopedie` before purchase. Check that guests can download every Browse PDF while paid note data still returns 403. Verify both previews play. The worker is bundled by Webpack. Catalog recordings are served from `public/previews`. Switch between Recording and MIDI, select a measure after zooming and verify the highlight follows the score. Check timeline seeking before playback and while paused. On Für Elise, select Two pages and verify that both sheets fit in full screen at 100%. Play a measure on the right page, check that the third page is centered below and exit with Escape. Print preview should still show three separate sheets. The free Letter listening tracks come from `public/practice`. Check that navigating from Home to Transcribe stops the floating player. Sign in with the emulator and check My Library → Favorites. No additional service configuration is needed.

Run `node tests/piano-roll.cjs` against the local site to check visual playback, pausing, seeking, source changes, full screen, toolbar alignment from 320px to 1280px, mobile tap targets and the public note limit. In the private reader, confirm the roll follows the saved level and style. In Browse, check both systems of every thumbnail remain visible and the controls fit on a 320px screen.

The arrangement suite checks that each style has matching instructions in the piano sheet music skill and exports valid notation at every level. The account fixture exercises all menu choices, sign-in from `/transcribe`, style restoration after checkout, Standard spacing on new transcriptions, the saved private score, and profile theme controls. Run `npm run test:accounts` for local background processing and `npm run test:queue` for the queued path. The fixtures verify automatic generation, GPT note replacement, read-only originals, fallback and export. The queue test also reloads the page while the job waits. Check that choosing **Multiple instruments** survives reload and a canceled checkout. The local OpenAI fixture verifies different worker instructions for mixed and solo recordings. Rebuild and deploy the review worker alongside the web app when these instructions change. Run `npm run test:worker` to exercise the bundled Lambda handler. These fixtures simulate GPT output and cannot measure transcription quality or actual latency.

Run `npm test`, `npm run typecheck`, `npm run build`, then `npm run test:accounts`. The latter starts Next on port 3199 with local DynamoDB, S3 and Stripe fixtures. It runs Firebase Authentication Emulator on port 9099 for a demo project and checks the Google popup, password confirmation at signup, email verification and the spam folder reminder, password reset, checkout return, profile edits, token renewal, revoked sessions and sign-out. Never set FIREBASE_AUTH_EMULATOR_HOST on a deployed site. The test redirects Stripe SDK calls to a local Checkout fixture, verifies cancel, return, duplicate payment prevention and refunds, then checks private exports. It preloads a local OpenAI response fixture and checks opt-in, review, PDF export, error fallback and account separation. It does not complete a real Google sign-in, OpenAI request or Stripe payment. Run `npm run test:flows` against a running guest demo. Browser tests use installed Google Chrome.

The optional `npm run test:s3` uses the real local profile, table and bucket. It checks signed requests from Chrome, overwrite protection, account isolation, concurrent favorite updates and deletion using a randomized account prefix. S3 request charges may apply.


## Background and browser regression checks

Run `npm run typecheck`, `npm test`, `npm run build:worker` and `npm run build`. Run `npm run test:accounts` and `npm run test:queue` sequentially. Both start an emulator. The queue test exercises the AWS SDK against a local HTTP stand-in and delivers messages to the worker after a page reload. Provider replies are fixtures. Unit tests include a simulated eight-minute review and duplicate delivery. These checks cannot confirm deployed IAM, queue redrive or provider balance.

Run `npm run test:youtube` against the local site for desktop and mobile previews, the five-minute transcription and ten-minute converter limits, and a three-second MP3 export at 320 kbps. It simulates the YouTube player and the catalog response with a synthetic test signal. Set `TEST_TONE_VIDEO` to include an original MP4 in both conversion and transcription tests. It checks that pasting a link and choosing an action requires no file picker, and that missing audio stops before sign-in. No YouTube API key is required. To test the linked source path, generate a local six-second test video and run the extractor and account tests in the Python environment above after building the site. Run `python tests/youtube-import.py` to check extraction and the destination key with AWS calls mocked. The account suite restores an MP3 draft, selects **Replace**, reloads and opens a YouTube link. It checks that the draft stays cleared, no file dialog opens and a private recording can only be read by its owner. It verifies catalog isolation, preference for private audio, the GPT opt-in on order review and MP3 conversion with an S3 fixture and simulated embedded player.

```sh
scratch=$(mktemp -d)
ffmpeg -v error -f lavfi -i color=s=256x144:r=10 -f lavfi -i sine=frequency=440 -t 6 -c:v libx264 -c:a aac "$scratch/input.mp4"
python scripts/extract-youtube.py "$scratch/input.mp4" --output "$scratch/tone.mp3"
TEST_LINKED_MP3="$scratch/tone.mp3" npm run test:accounts
# With the local site running
TEST_TONE_VIDEO="$scratch/input.mp4" npm run test:youtube
```

With the site running, run `npm run test:routes`, `npm run test:carousel` and `npm run test:converter` in Chrome. The routes test covers direct visits, old hash links, browser history, shared layout continuity and the local New Year rollover. Set `TEST_ORIGIN` to change the local address. The converter test verifies that removing a file restores the YouTube input. It covers invalid input, mono/stereo WAV conversion, selection playback, MP3 input, clip duration and channel content, reset, transfer of trim points, loop playback, fades, bitrate, naming and no external requests. It also checks a ten-minute export, rejection at ten minutes and one second and the five-minute transcription limit. To include a local one-second silent stereo video fixture, set `TEST_SILENT_VIDEO` to its absolute path.


Run `npm run test:theme` and `npm run test:editor` against a local site. The tests use a fresh Chrome session, simulated light and dark preferences, and the existing 1888 Für Elise score. Check that My Library opens `/editor` as a separate page. Open a file, select notes, undo and redo with the toolbar and keyboard, and download a revised score without sending a POST request. Verify that canceling the discard prompt keeps your edits. Open a transcription card, reload its private `/library/[id]` page and verify that the notation, measure playback, zoom and two-page view work. Make an edit, save a copy and confirm that the new page opens and the original is unchanged. Editing requires no new API key, worker, storage permission or service.
