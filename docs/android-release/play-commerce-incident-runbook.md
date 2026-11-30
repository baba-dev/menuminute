# Play commerce incident runbook

Do not treat a local timeout, missing token, empty restore or expired screen as proof that a customer was not charged. Keep paid rollout disabled until acceptance is recorded.

## Unresolved checkout

1. Ask the owner to restore from the original Google Play account and check Google Play subscriptions/order history. Never request passwords, card details or purchase tokens over chat/email.
2. Inspect the restricted billing ledger/attempt using authorized operator access; correlate the organization, product, attempt ID and provider order in Play Console. Confirm RTDN delivery and run the restricted reconciliation sweep for known tokens.
3. An open attempt with no token cannot be automatically proven unpaid. Only after independently verifying no payable or pending purchase remains, an authorized database operator may close the exact open attempt in a transaction holding the organization row lock. Retain the attempt row and record incident ID, evidence, operator and timestamp. Never delete history or fabricate a provider expiry.
4. If the order exists, reconcile the exact verified token rather than opening another payment.

## Conflict / duplicate charge

Inspect both providers, organization and exact order; check whether a legitimate replacement or upgrade occurred. No automatic refunds or entitlement overrides. For a verified duplicate charge, use authorized Play Console refund/revoke workflow after confirming the target order. Verify RTDN, persisted void fence and absence of duplicate grants. Do not clear conflict flags to bypass verification; escalate if Google still reports a payable conflict. Document provider state, refund reference and entitlement result.

## Acceptance

Test delayed cancelled attempt A arriving after B, app death before callback, concurrent restore/RTDN, refund followed by stale active response, later valid renewal, wrong organization, pending cancellation without expiry and cross-provider checkout race. Record license-tester evidence. Scheduled sweep must run with restricted billing credentials; verify timer health and alert on recurring failures. Never log raw tokens or credentials.

## Plan replacement and legacy web checkout

New Play Ordering-to-Kitchen purchases are blocked while a Play subscription is live; the old implementation opened a second full-price subscription before cancelling renewal. Do not re-enable until a real Google Play replacement/proration flow has been validated. Existing verified purchases are still reconciled. An unresolved Razorpay creation also blocks further checkout on either provider, even after the old two-minute window. Inspect the provider dashboard and reconcile the original reservation; do not create another subscription on an ambiguous network failure.

Out-of-app re-subscription can recover via a known verified same-product predecessor token when the provider supplies no explicit new account/profile identifiers. A conflicting or unknown identifier is not guessed. Pull-based Voided Purchases backfill remains an operational release gate; RTDN and known-token sweep alone cannot guarantee discovery of every missed refund.
