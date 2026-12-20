-- The provider-verified order ID is the refund fence, not a transient RTDN flag.
CREATE TABLE app_private.play_voided_orders (
 purchase_token text NOT NULL REFERENCES app_private.play_purchases(purchase_token),
 order_id text NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(purchase_token,order_id)
);
REVOKE ALL ON app_private.play_voided_orders FROM PUBLIC,menuminute_app,menuminute_worker,menuminute_billing;

-- Known-token reconciliation: no provider credentials or tokens exposed to app/worker roles.
-- Pending cancellation can legitimately have no expiry. Do not invent a paid period.
ALTER TABLE app_private.play_purchases ADD COLUMN conflict_review_required boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION app_private.record_play_state(
  p_event text,p_token text,p_product text,p_play_product text,p_base_plan text,
  p_state text,p_expiry timestamptz,p_auto_renewing boolean,p_order text,
  p_linked_token text,p_test boolean,p_acknowledged boolean,p_currency text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE pur app_private.play_purchases%ROWTYPE;
        entitled boolean; new_state text; gid text; cur entitlement_grants%ROWTYPE;
        cap text:=CASE p_product WHEN 'kitchen_pro' THEN 'kitchen.new' ELSE 'ordering.new' END;
        bundle text;
        ccy text:=CASE WHEN p_currency='INR' THEN 'INR' ELSE 'USD' END;
BEGIN
  IF length(p_event) NOT BETWEEN 8 AND 256
     OR p_state NOT IN ('pending','active','canceled','grace','on_hold','paused','expired','revoked')
     OR p_product NOT IN ('ordering','kitchen_pro') OR length(p_play_product) NOT BETWEEN 1 AND 200
     OR (p_state IN ('active','canceled','grace','on_hold','paused') AND p_expiry IS NULL)
  THEN RAISE EXCEPTION 'Invalid Google Play subscription state' USING ERRCODE='22023'; END IF;
  -- Match registration's organization-first lock ordering, including linked replacements.
  SELECT * INTO pur FROM app_private.play_purchases WHERE purchase_token=p_token;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown Google Play purchase' USING ERRCODE='22023'; END IF;
  PERFORM 1 FROM organizations WHERE id=pur.organization_id FOR UPDATE;
  SELECT * INTO pur FROM app_private.play_purchases WHERE purchase_token=p_token FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown Google Play purchase' USING ERRCODE='22023'; END IF;
  IF pur.product_key<>p_product THEN
    RAISE EXCEPTION 'Purchase product mismatch' USING ERRCODE='42501';
  END IF;
  IF pur.state='replaced' THEN RETURN jsonb_build_object('state','replaced','entitled',false); END IF;
  -- Event idempotency: a redelivered notification re-evaluates the same re-queried state harmlessly,
  -- but is recorded once.
  INSERT INTO app_private.play_events(event_id,purchase_token,kind,resulting_state)
    VALUES(p_event,p_token,'state',p_state) ON CONFLICT (event_id) DO NOTHING;

  IF p_state='revoked' AND p_order IS NOT NULL THEN
    INSERT INTO app_private.play_voided_orders(purchase_token,order_id) VALUES(p_token,p_order)
    ON CONFLICT DO NOTHING;
  END IF;
  -- A later restore/sweep cannot resurrect a refunded order. A genuine new
  -- order may restore access; absence of an order is not evidence of renewal.
  IF p_state IN ('active','canceled','grace') AND (
    EXISTS(SELECT 1 FROM app_private.play_voided_orders v WHERE v.purchase_token=p_token
      AND v.order_id=COALESCE(p_order,pur.latest_order_id))
    OR (pur.state='revoked' AND (p_order IS NULL OR p_order IS NOT DISTINCT FROM pur.latest_order_id))
  ) THEN p_state:='revoked'; END IF;
  IF p_linked_token IS NOT NULL AND EXISTS(
    SELECT 1 FROM app_private.play_purchases old WHERE old.purchase_token=p_linked_token
     AND old.organization_id<>pur.organization_id
  ) THEN RAISE EXCEPTION 'Linked purchase belongs to another organization' USING ERRCODE='42501'; END IF;
  entitled:=p_state IN ('active','canceled','grace') AND p_expiry>clock_timestamp();
  new_state:=CASE WHEN p_state IN ('active','canceled','grace') AND NOT entitled THEN 'expired' ELSE p_state END;

  SELECT * INTO cur FROM entitlement_grants WHERE id=pur.active_grant_id;

  IF entitled AND (pur.conflict_review_required OR pur.state='conflict' OR EXISTS(
    SELECT 1 FROM app_private.razorpay_subscriptions r WHERE r.organization_id=pur.organization_id
    AND (r.status IN ('authenticated','active','pending') AND r.cancel_requested_at IS NULL
      OR r.current_end>clock_timestamp())
  )) THEN
    UPDATE entitlement_grants SET revoked_at=clock_timestamp()
      WHERE id=pur.active_grant_id AND revoked_at IS NULL;
    UPDATE app_private.play_purchases SET state='conflict',conflict_review_required=true,expiry_time=p_expiry,
      auto_renewing=p_auto_renewing,latest_order_id=COALESCE(p_order,latest_order_id),
      play_product_id=p_play_product,base_plan_id=p_base_plan,test_purchase=p_test,
      last_verified_at=clock_timestamp(),updated_at=clock_timestamp(),active_grant_id=NULL
      WHERE purchase_token=p_token;
    RETURN jsonb_build_object('state','conflict','entitled',false);
  END IF;
  IF entitled THEN
    -- Only an operator-approved global Kitchen release allows provider-paid Kitchen grants.
    IF cap='kitchen.new' AND NOT app_private.kitchen_commerce_enabled()
       AND (NOT FOUND OR cur.revoked_at IS NOT NULL OR cur.ends_at<>p_expiry) THEN
      RAISE EXCEPTION 'Kitchen Pro paid release has not been approved' USING ERRCODE='42501';
    END IF;
    IF NOT FOUND OR cur.revoked_at IS NOT NULL OR cur.ends_at<=clock_timestamp() OR cur.ends_at<>p_expiry THEN
      UPDATE entitlement_grants SET revoked_at=clock_timestamp()
       WHERE id=pur.active_grant_id AND revoked_at IS NULL;
      -- Resubscribe / plan-change flows give the new token a link to the one it replaces. Stop honoring
      -- the old token first (same organization only) so one subscription never holds two live grants
      -- and the old grant is not mistaken for a competing entitlement below.
      IF p_linked_token IS NOT NULL AND p_linked_token<>p_token THEN
        UPDATE entitlement_grants SET revoked_at=clock_timestamp()
         WHERE revoked_at IS NULL AND id=(
           SELECT old.active_grant_id FROM app_private.play_purchases old
            WHERE old.purchase_token=p_linked_token AND old.organization_id=pur.organization_id);
        UPDATE app_private.play_purchases SET state='replaced',active_grant_id=NULL,
          updated_at=clock_timestamp()
         WHERE purchase_token=p_linked_token AND organization_id=pur.organization_id;
      END IF;
      IF EXISTS(SELECT 1 FROM entitlement_grants e WHERE e.organization_id=pur.organization_id
          AND e.capability=cap AND e.revoked_at IS NULL
          AND e.operator NOT IN ('auto-trial','dunning-grace')
          AND e.starts_at<p_expiry AND e.ends_at>clock_timestamp()) THEN
        -- Another paid/operator entitlement already covers this window. Google has been paid, so never
        -- fail silently and never double-grant: surface for refund/cancellation by an operator.
        UPDATE app_private.play_purchases SET state='conflict',conflict_review_required=true,expiry_time=p_expiry,
          auto_renewing=p_auto_renewing,latest_order_id=COALESCE(p_order,latest_order_id),play_product_id=p_play_product,
          base_plan_id=p_base_plan,test_purchase=p_test,last_verified_at=clock_timestamp(),
          updated_at=clock_timestamp(),active_grant_id=NULL
         WHERE purchase_token=p_token;
        RETURN jsonb_build_object('state','conflict','entitled',false);
      END IF;
      -- A verified purchase supersedes an automatic trial / retry grace window.
      UPDATE entitlement_grants SET revoked_at=clock_timestamp()
       WHERE organization_id=pur.organization_id AND capability='ordering.new'
         AND operator IN ('auto-trial','dunning-grace') AND revoked_at IS NULL AND ends_at>clock_timestamp();
      gid:=gen_random_uuid()::text;
      INSERT INTO entitlement_grants(id,organization_id,capability,billing_currency,starts_at,ends_at,
        operator,reason,request_key)
      VALUES(gid,pur.organization_id,cap,ccy,clock_timestamp(),p_expiry,'google-play',
        'Verified Google Play subscription '||COALESCE(p_order,'(no order)'),
        'play:'||gen_random_uuid()::text);
      IF cap='kitchen.new' THEN
        -- Kitchen Pro includes ordering: minted from the SAME verified purchase, never a guessed plan.
        IF NOT EXISTS(SELECT 1 FROM entitlement_grants e WHERE e.organization_id=pur.organization_id
            AND e.capability='ordering.new' AND e.revoked_at IS NULL
            AND e.starts_at<=clock_timestamp() AND e.ends_at>=p_expiry) THEN
          bundle:=gen_random_uuid()::text;
          INSERT INTO entitlement_grants(id,organization_id,capability,billing_currency,starts_at,ends_at,
            operator,reason,request_key)
          VALUES(bundle,pur.organization_id,'ordering.new',ccy,clock_timestamp(),p_expiry,'google-play',
            'Kitchen Pro bundled ordering via verified Google Play purchase',
            'play:'||gen_random_uuid()::text);
          INSERT INTO app_private.kitchen_paid_ordering_grants(kitchen_grant_id,ordering_grant_id)
            VALUES(gid,bundle);
        END IF;
      END IF;
    ELSE
      gid:=cur.id;
    END IF;
  ELSE
    -- Hold/pause/expiry/revocation/pending: any still-running Play grant ends now. Never trust a Play
    -- expiry timestamp alone for a revoked purchase.
    UPDATE entitlement_grants SET revoked_at=clock_timestamp()
     WHERE id=pur.active_grant_id AND revoked_at IS NULL AND ends_at>clock_timestamp();
    gid:=NULL;
  END IF;

  UPDATE app_private.play_purchases SET state=new_state,expiry_time=COALESCE(p_expiry,expiry_time),
    auto_renewing=p_auto_renewing,latest_order_id=COALESCE(p_order,latest_order_id),
    linked_purchase_token=COALESCE(p_linked_token,linked_purchase_token),
    play_product_id=p_play_product,base_plan_id=p_base_plan,test_purchase=p_test,
    acknowledged_at=CASE WHEN p_acknowledged THEN COALESCE(acknowledged_at,clock_timestamp())
                         ELSE acknowledged_at END,
    active_grant_id=gid,billing_currency=ccy,last_verified_at=clock_timestamp(),
    updated_at=clock_timestamp()
   WHERE purchase_token=p_token;

  -- Ready outlets begin kitchen routing now; unconfigured outlets stay on the merchant board.
  IF entitled AND cap='kitchen.new' THEN
    PERFORM app_private.kitchen_auto_paid_activate(r.id)
      FROM restaurants r WHERE r.organization_id=pur.organization_id AND r.is_active;
  END IF;
  RETURN jsonb_build_object('state',new_state,'entitled',entitled,'grantId',gid);
END $$;
REVOKE ALL ON FUNCTION app_private.record_play_state(text,text,text,text,text,text,timestamptz,boolean,text,text,boolean,boolean,text)
  FROM PUBLIC,menuminute_app,menuminute_worker;
GRANT EXECUTE ON FUNCTION app_private.record_play_state(text,text,text,text,text,text,timestamptz,boolean,text,text,boolean,boolean,text)
  TO menuminute_billing;


ALTER TABLE app_private.play_purchases ADD COLUMN reconcile_after timestamptz NOT NULL DEFAULT clock_timestamp();
ALTER TABLE app_private.play_purchases ADD COLUMN reconcile_lease text;
CREATE INDEX play_reconcile_due ON app_private.play_purchases(reconcile_after)
 WHERE state IN ('registered','pending','active','grace','on_hold','paused','canceled','conflict');

CREATE FUNCTION app_private.claim_play_reconciliation()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE chosen text; lease text:=gen_random_uuid()::text;
BEGIN
 SELECT p.purchase_token INTO chosen FROM app_private.play_purchases p
 WHERE p.reconcile_after<=clock_timestamp()
 AND (p.state IN ('registered','pending','active','grace','on_hold','paused','conflict')
 OR (p.state='canceled' AND p.expiry_time>clock_timestamp()-interval '7 days'))
 ORDER BY p.reconcile_after,p.created_at FOR UPDATE SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE app_private.play_purchases SET reconcile_after=clock_timestamp()+interval '5 minutes',
 reconcile_lease=lease WHERE purchase_token=chosen;
 RETURN jsonb_build_object('token',chosen,'lease',lease);
END $$;
REVOKE ALL ON FUNCTION app_private.claim_play_reconciliation() FROM PUBLIC,menuminute_app,menuminute_worker;
GRANT EXECUTE ON FUNCTION app_private.claim_play_reconciliation() TO menuminute_billing;

CREATE FUNCTION app_private.finish_play_reconciliation(p_token text,p_lease text,p_ok boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 UPDATE app_private.play_purchases SET reconcile_lease=NULL,
 reconcile_after=clock_timestamp()+CASE WHEN NOT p_ok THEN interval '15 minutes'
 WHEN state IN ('registered','pending') OR (state IN ('active','grace','canceled') AND acknowledged_at IS NULL)
 THEN interval '10 minutes'
 WHEN state='conflict' THEN interval '1 hour' ELSE interval '6 hours' END
 WHERE purchase_token=p_token AND reconcile_lease=p_lease;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION app_private.finish_play_reconciliation(text,text,boolean) FROM PUBLIC,menuminute_app,menuminute_worker;
GRANT EXECUTE ON FUNCTION app_private.finish_play_reconciliation(text,text,boolean) TO menuminute_billing;

-- Acknowledgement is a monotonic fact about the token. Never re-apply a stale
-- entitlement snapshot just because Google acknowledged it after a newer event.
CREATE FUNCTION app_private.mark_play_acknowledged(p_token text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 UPDATE app_private.play_purchases SET acknowledged_at=COALESCE(acknowledged_at,clock_timestamp()),
 updated_at=clock_timestamp() WHERE purchase_token=p_token;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION app_private.mark_play_acknowledged(text) FROM PUBLIC,menuminute_app,menuminute_worker;
GRANT EXECUTE ON FUNCTION app_private.mark_play_acknowledged(text) TO menuminute_billing;

-- Include the registered-but-not-yet-verified rows in the owner view, never tokens.
CREATE OR REPLACE FUNCTION app_private.play_subscription_state(p_org text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT app_private.org_admin(p_org,true,true) THEN
  RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 RETURN COALESCE((
  SELECT jsonb_agg(jsonb_build_object('product',product_key,'state',state,
   'currentPeriodEnd',expiry_time,'autoRenewing',auto_renewing,'createdAt',created_at,
   'testPurchase',test_purchase) ORDER BY created_at DESC)
  FROM app_private.play_purchases WHERE organization_id=p_org AND state<>'replaced'
 ),'[]'::jsonb) || COALESCE((
  SELECT jsonb_agg(jsonb_build_object('product',product_key,'state','checkout_unresolved',
    'currentPeriodEnd',NULL,'autoRenewing',false,'createdAt',created_at))
  FROM app_private.play_checkout_reservations WHERE organization_id=p_org AND status='open' AND created_at>clock_timestamp()-interval '30 minutes'
 ),'[]'::jsonb);
END $$;

-- The ordinary app role must not pre-bind a bearer token. Only the billing
-- identity can register a legacy token after Developer API and owner checks.
REVOKE ALL ON FUNCTION app_private.register_play_purchase(text,text,text) FROM PUBLIC,menuminute_app,menuminute_worker,menuminute_billing;
CREATE FUNCTION app_private.register_verified_legacy_play(p_token text,p_org text,p_product text,p_actor text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v app_private.play_purchases%ROWTYPE;
BEGIN
 IF p_product NOT IN ('ordering','kitchen_pro') OR length(p_token) NOT BETWEEN 16 AND 4096
 THEN RAISE EXCEPTION 'Invalid purchase' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM organizations WHERE id=p_org AND is_active FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM organization_members m WHERE m.organization_id=p_org
   AND m.user_id=p_actor AND m.is_active AND m.role='owner')
 THEN RAISE EXCEPTION 'Owner authorization required' USING ERRCODE='42501'; END IF;
 INSERT INTO app_private.play_purchases(purchase_token,organization_id,product_key,created_by)
 VALUES(p_token,p_org,p_product,p_actor) ON CONFLICT(purchase_token) DO NOTHING;
 SELECT * INTO v FROM app_private.play_purchases WHERE purchase_token=p_token;
 IF v.organization_id<>p_org OR v.product_key<>p_product
 THEN RAISE EXCEPTION 'Purchase already bound' USING ERRCODE='42501'; END IF;
 RETURN v.state;
END $$;
REVOKE ALL ON FUNCTION app_private.register_verified_legacy_play(text,text,text,text) FROM PUBLIC,menuminute_app,menuminute_worker;
GRANT EXECUTE ON FUNCTION app_private.register_verified_legacy_play(text,text,text,text) TO menuminute_billing;

-- Retain authenticated voided-order evidence, including earlier billing cycles.
CREATE FUNCTION app_private.remember_play_void(p_token text,p_order text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE pur app_private.play_purchases%ROWTYPE;
BEGIN
 IF p_order IS NULL OR length(p_order) NOT BETWEEN 1 AND 200 THEN
   RAISE EXCEPTION 'Invalid voided order' USING ERRCODE='22023';
 END IF;
 SELECT * INTO pur FROM app_private.play_purchases WHERE purchase_token=p_token;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM organizations WHERE id=pur.organization_id FOR UPDATE;
 SELECT * INTO pur FROM app_private.play_purchases WHERE purchase_token=p_token FOR UPDATE;
 INSERT INTO app_private.play_voided_orders(purchase_token,order_id) VALUES(p_token,p_order)
 ON CONFLICT DO NOTHING;
 -- Exact authenticated void of the latest known paid order ends its grant even
 -- if the Developer API is temporarily unavailable. Earlier cycles never do.
 IF pur.latest_order_id=p_order AND pur.state<>'replaced' THEN
   UPDATE entitlement_grants SET revoked_at=clock_timestamp()
   WHERE id=pur.active_grant_id AND revoked_at IS NULL;
   UPDATE app_private.play_purchases SET state='revoked',active_grant_id=NULL,
     updated_at=clock_timestamp() WHERE purchase_token=p_token;
 END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION app_private.remember_play_void(text,text) FROM PUBLIC,menuminute_app,menuminute_worker;
GRANT EXECUTE ON FUNCTION app_private.remember_play_void(text,text) TO menuminute_billing;

-- Recover a same-product related subscription only when Google supplies its
-- predecessor token and that token has an already verified ledger owner.
-- No guess from email, device or caller; no unrelated checkout hold is released.
CREATE FUNCTION app_private.recover_related_play_purchase(p_token text,p_previous text,p_product text,p_expected_org text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE prev app_private.play_purchases%ROWTYPE; found_purchase app_private.play_purchases%ROWTYPE;
BEGIN
 IF p_token=p_previous OR length(p_token) NOT BETWEEN 16 AND 4096
 OR p_product NOT IN ('ordering','kitchen_pro') THEN RETURN NULL; END IF;
 SELECT * INTO prev FROM app_private.play_purchases WHERE purchase_token=p_previous
 AND product_key=p_product AND last_verified_at IS NOT NULL
 AND (p_expected_org IS NULL OR organization_id=p_expected_org);
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM 1 FROM organizations WHERE id=prev.organization_id AND is_active FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 INSERT INTO app_private.play_purchases(purchase_token,organization_id,product_key,created_by)
 VALUES(p_token,prev.organization_id,prev.product_key,prev.created_by)
 ON CONFLICT(purchase_token) DO NOTHING;
 SELECT * INTO found_purchase FROM app_private.play_purchases WHERE purchase_token=p_token;
 IF found_purchase.organization_id<>prev.organization_id OR found_purchase.product_key<>p_product
 THEN RAISE EXCEPTION 'Purchase already bound' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('organizationId',found_purchase.organization_id,'product',found_purchase.product_key,'state',found_purchase.state);
END $$;
REVOKE ALL ON FUNCTION app_private.recover_related_play_purchase(text,text,text,text) FROM PUBLIC,menuminute_app,menuminute_worker;
GRANT EXECUTE ON FUNCTION app_private.recover_related_play_purchase(text,text,text,text) TO menuminute_billing;
