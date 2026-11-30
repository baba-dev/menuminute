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
