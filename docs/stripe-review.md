# maipiano.com · Stripe Payments review

Reviewed December 23, 2026 against the Stripe MCP implementation planner's accepted **one-time payment with Checkout** blueprint for the maipiano sandbox. The recommended integration is Stripe-hosted web Checkout, with account-based digital delivery. I assumed direct sales by maipiano.com and no subscriptions or payouts to other sellers. Managed Payments eligibility has not been established.

## What customers pay for

The app sells individually priced MusicXML and piano MP3 bundles. All current catalog PDFs and the digital files for Bach’s Prelude in C Major are free. Personal transcription now requires verified sign-in and a one-time payment of $4.99 per recording. The server checks payment before serving the detection model, accepting the generated score and starting GPT transcription when it is configured. Settings, edits and repeat downloads are included. See [paid transcription and score files](architecture.md#paid-transcription-and-score-files).

This implementation gates access to the service. Once a paid browser receives the Basic Pitch model, it can retain a copy. The account and payment checks on the server protect cloud work. A future service that must enforce strict per-file processing could run detection in the SQS worker. The local Checkout fixture covers the new flow. A real sandbox payment is still a launch check.

## Sandbox and runtime readiness

| Check | Finding |
| --- | --- |
| Stripe MCP | OAuth connected to the maipiano sandbox. Only test mode was inspected. |
| Active Stripe Products | Zero. [Current checkout](../lib/payments.ts) creates inline price data, so an empty catalog does not prevent a sandbox payment. |
| Registered webhook endpoints | Zero returned by the sandbox API. Stripe CLI forwarding can be used locally. A hosted endpoint is needed for reliable delivery after the customer closes the tab. |
| Local runtime | December 24 update — S3 and Stripe sandbox keys are configured locally. Customer checkout now uses Firebase Google sign-in. MCP authorization is separate from the application's credentials. |
| Account changes | December 24 update — a restricted Checkout key and an unpaid test Checkout Session were created in the sandbox. Expiring the session delivered a verified CLI webhook and updated the temporary S3 ledger. No live settings were changed. |

## Keep these parts

- The [checkout route](../app/api/checkout/route.ts) checks sign-in, request origin and catalog ID. Prices come from the server. [Checkout](../lib/payments.ts) creates a pending order before calling Stripe, passes the order ID as an idempotency key, and reuses open sessions.
- The [browser](../app/dialogs.tsx) follows the Stripe URL. The [return route](../app/api/checkout/return/route.ts) retrieves the session, verifies ownership and only confirms a completed, paid purchase.
- The [webhook route](../app/api/webhooks/stripe/route.ts) verifies the raw body with the Stripe SDK. The [order update](../lib/payments.ts) checks currency, amount, customer, product, mode and identifiers. A conditional update guards against repeated fulfillment. Full refunds revoke future access.
- The [S3 order ledger](../lib/orders.ts) separates test and live purchases by account. Conditional writes guard concurrent order creation. Each webhook ID and its resulting order status are saved together. The initial checkout captures product copy, amount and return origin for retries.

## Recommended work in priority order

1. **Verify a real sandbox purchase.** Follow the [setup guide](backend.md). Verify Firebase Google sign-in and private S3 access, set the Stripe sandbox secret and signing secret in the ignored environment file, and use Stripe CLI forwarding or an HTTPS sandbox webhook. Pin the deployed origin, verify the customer-facing brand and domain, and disable demo mode in production. Use a test card and close the tab before the success redirect. Verify library access from a second browser and then test a full refund.
2. **Reconcile webhook state.** [The handler](../lib/payments.ts) acts on signed event snapshots. Retrieve the latest Stripe Session or refund state by ID before updating the order. Retain the current conditional transitions. Monitor failed deliveries and retry transient errors. See [Stripe webhook guidance](https://docs.stripe.com/webhooks).
3. **Handle long checkout outages.** The app stores parameters and reuses an existing Session ID. Reconcile unknown creation outcomes before retrying beyond [Stripe’s idempotency retention window](https://docs.stripe.com/api/idempotent_requests).
4. **Plan payment method expansion.** The app currently restricts payment methods to cards. Test Dashboard-managed methods and Link. Add a visible pending state and verify delayed payment failures in the sandbox. Review Adaptive Pricing and taxes against the current exact USD total and refund checks before enabling them. Keep fulfillment restricted to confirmed payments. See [Checkout fulfillment](https://docs.stripe.com/checkout/fulfillment).
5. **Use reusable prices for the fixed catalog.** The planner recommends one product and default price per paid work. Confirm the sample prices and tax treatment first. Map sandbox and live Price IDs separately to the server catalog, with one unit per checkout. Keep server-side price validation. For the installed Stripe SDK the explicit hosted web settings are `ui_mode: 'hosted_page'` and `origin_context: 'web'`. See [Stripe-hosted Checkout](https://docs.stripe.com/payments/accept-a-payment?payment-ui=checkout&ui=stripe-hosted).

## Test coverage

The repository includes [checkout request tests](../tests/checkout.test.mjs), [S3 isolation tests](../tests/storage.test.mjs), [account and webhook flows](../tests/account-flows.mjs), and [guest browser tests](../tests/flows.cjs). These use local services and fixtures. Add explicit tests for a lost creation response followed by changed catalog data, delayed failures, and reconciliation after a missed webhook. Validate a real sandbox payment before launch.
