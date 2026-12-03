-- Shared organization-row checkout lock prevents concurrent Play intents and
-- web checkout reservations. A provider sheet is not an entitlement.
CREATE TABLE app_private.play_checkout_reservations (
 organization_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 product_key text NOT NULL CHECK(product_key IN ('ordering','kitchen_pro')),
 attempt_id text PRIMARY KEY,
 status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','cancelled','associated')),
 obfuscated_account_id text NOT NULL,
 play_product_id text NOT NULL,
 base_plan_id text NOT NULL,
 initiated_by text REFERENCES users(id) ON DELETE SET NULL,
 resolved_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX play_one_open_checkout ON app_private.play_checkout_reservations(organization_id) WHERE status='open';
REVOKE ALL ON app_private.play_checkout_reservations FROM PUBLIC,menuminute_app,menuminute_worker,menuminute_billing;

CREATE OR REPLACE FUNCTION app_private.play_checkout_blocker(p_org text,p_product text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE cap text:=CASE p_product WHEN 'kitchen_pro' THEN 'kitchen.new' ELSE 'ordering.new' END;
BEGIN
  IF NOT app_private.org_admin(p_org,true,true) THEN
    RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501';
  END IF;
  IF p_product NOT IN ('ordering','kitchen_pro') THEN
    RAISE EXCEPTION 'Invalid product' USING ERRCODE='22023';
  END IF;
  IF p_product='kitchen_pro' AND NOT app_private.kitchen_commerce_enabled()
  THEN RETURN 'kitchen_unavailable'; END IF;
  IF EXISTS(SELECT 1 FROM app_private.razorpay_subscriptions s WHERE s.organization_id=p_org
      AND (s.status IN ('created','authenticated','pending','active') AND s.cancel_requested_at IS NULL
        OR s.current_end>clock_timestamp()))
  THEN RETURN 'razorpay'; END IF;
  IF EXISTS(SELECT 1 FROM app_private.play_purchases p WHERE p.organization_id=p_org
      AND ((p.state IN ('registered','pending','conflict','on_hold','paused'))
        OR (p.state IN ('active','grace') AND (p.expiry_time IS NULL OR p.expiry_time>clock_timestamp()))
        OR (p.state='canceled' AND p.expiry_time>clock_timestamp())))
  THEN RETURN 'play'; END IF;
  -- Do not open a second full-price Play subscription over an existing one.
  -- A genuine replacement flow requires separate verified proration support.
  IF EXISTS(SELECT 1 FROM app_private.play_checkout_reservations c WHERE c.organization_id=p_org
      AND c.status='open' AND c.created_at>clock_timestamp()-interval '30 minutes') THEN RETURN 'checkout_in_progress'; END IF;
  IF app_private.entitlement_blocks_checkout(p_org,cap) THEN RETURN 'entitlement'; END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app_private.play_checkout_blocker(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.play_checkout_blocker(text,text) TO menuminute_app;

-- Web role: Razorpay checkout must also refuse while Play is billing (the reverse guard).
CREATE OR REPLACE FUNCTION app_private.play_subscription_blocks_razorpay(p_org text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT app_private.org_admin(p_org,true,true) AND (EXISTS(
    SELECT 1 FROM app_private.play_purchases p WHERE p.organization_id=p_org
      AND (p.state IN ('registered','pending','conflict','on_hold','paused')
        OR (p.state IN ('active','canceled','grace') AND p.expiry_time>clock_timestamp())))
    OR EXISTS(SELECT 1 FROM app_private.play_checkout_reservations c WHERE c.organization_id=p_org
      AND c.status='open' AND c.created_at>clock_timestamp()-interval '30 minutes'))
$$;
REVOKE ALL ON FUNCTION app_private.play_subscription_blocks_razorpay(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.play_subscription_blocks_razorpay(text) TO menuminute_app;



CREATE FUNCTION app_private.reserve_play_checkout(p_org text,p_product text,p_binding text,p_sku text,p_plan text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE reason text; binding text; attempt text:=gen_random_uuid()::text;
BEGIN
 IF NOT app_private.org_admin(p_org,true,false) THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM organizations WHERE id=p_org AND is_active FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Organization unavailable' USING ERRCODE='42501'; END IF;
 -- Existing Razorpay reservation takes the same organization lock. Do not race
 -- its provider call or an already-created payable subscription.
 IF EXISTS(SELECT 1 FROM app_private.razorpay_checkout_intents i WHERE i.organization_id=p_org
    AND i.status='creating')
 THEN RETURN jsonb_build_object('blocker','razorpay'); END IF;
 -- An abandoned sheet must not lock the organization forever. A late purchase token can still
 -- be associated through recover_play_attempt, which accepts any non-associated attempt.
 UPDATE app_private.play_checkout_reservations SET status='cancelled',resolved_at=clock_timestamp()
 WHERE organization_id=p_org AND status='open' AND created_at<=clock_timestamp()-interval '30 minutes';
 reason:=app_private.play_checkout_blocker(p_org,p_product);
 IF reason IS NOT NULL THEN RETURN jsonb_build_object('blocker',reason); END IF;
 binding:=app_private.prepare_play_checkout(p_org,p_product,p_binding,p_sku,p_plan);
 INSERT INTO app_private.play_checkout_reservations(organization_id,product_key,attempt_id,initiated_by,obfuscated_account_id,play_product_id,base_plan_id)
 VALUES(p_org,p_product,attempt,nullif(current_setting('app.actor_id',true),''),binding,p_sku,p_plan);
 RETURN jsonb_build_object('binding',binding,'attemptId',attempt);
END $$;
REVOKE ALL ON FUNCTION app_private.reserve_play_checkout(text,text,text,text,text) FROM PUBLIC,menuminute_worker,menuminute_billing;
GRANT EXECUTE ON FUNCTION app_private.reserve_play_checkout(text,text,text,text,text) TO menuminute_app;

-- Only the initiator may release the exact attempt after an explicit sheet
-- cancellation. A timeout or transport error is NOT a cancellation.
CREATE FUNCTION app_private.cancel_play_checkout(p_org text,p_attempt text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT app_private.org_admin(p_org,true,false) THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM organizations WHERE id=p_org FOR UPDATE;
 UPDATE app_private.play_checkout_reservations SET status='cancelled',resolved_at=clock_timestamp()
 WHERE organization_id=p_org AND attempt_id=p_attempt AND status='open'
 AND initiated_by=nullif(current_setting('app.actor_id',true),'');
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION app_private.cancel_play_checkout(text,text) FROM PUBLIC,menuminute_worker,menuminute_billing;
GRANT EXECUTE ON FUNCTION app_private.cancel_play_checkout(text,text) TO menuminute_app;

-- Enforce the reciprocal guard INSIDE the existing Razorpay reservation lock.
ALTER FUNCTION app_private.begin_razorpay_checkout(text,text) RENAME TO begin_razorpay_checkout_v1;
REVOKE ALL ON FUNCTION app_private.begin_razorpay_checkout_v1(text,text) FROM PUBLIC,menuminute_app,menuminute_worker,menuminute_billing;
CREATE FUNCTION app_private.begin_razorpay_checkout(p_org text,p_product text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT app_private.org_admin(p_org,true,false) THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM organizations WHERE id=p_org AND is_active FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Organization unavailable' USING ERRCODE='42501'; END IF;
 IF app_private.play_subscription_blocks_razorpay(p_org)
 OR EXISTS(SELECT 1 FROM app_private.razorpay_checkout_intents i WHERE i.organization_id=p_org AND i.status='creating')
 THEN RETURN jsonb_build_object('state','in_progress'); END IF;
 RETURN app_private.begin_razorpay_checkout_v1(p_org,p_product);
END $$;
REVOKE ALL ON FUNCTION app_private.begin_razorpay_checkout(text,text) FROM PUBLIC,menuminute_worker,menuminute_billing;
GRANT EXECUTE ON FUNCTION app_private.begin_razorpay_checkout(text,text) TO menuminute_app;

-- Preserve every attempt. Google returns the exact non-PII obfuscated profile ID.
-- An old token may arrive after a later attempt starts; it must not release it.
CREATE FUNCTION app_private.recover_play_attempt(p_token text,p_binding text,p_product text,p_sku text,p_plan text,p_expected_org text,p_attempt text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a app_private.play_checkout_reservations%ROWTYPE; found_purchase jsonb;
BEGIN
 SELECT * INTO a FROM app_private.play_checkout_reservations WHERE attempt_id=p_attempt
 AND obfuscated_account_id=p_binding AND product_key=p_product AND play_product_id=p_sku AND base_plan_id=p_plan
 AND (p_expected_org IS NULL OR organization_id=p_expected_org);
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM 1 FROM organizations WHERE id=a.organization_id AND is_active FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 found_purchase:=app_private.recover_play_purchase(p_token,p_binding,p_product,p_sku,p_plan,a.organization_id);
 IF found_purchase IS NULL THEN RETURN NULL; END IF;
 UPDATE app_private.play_checkout_reservations SET status='associated',resolved_at=clock_timestamp()
 WHERE attempt_id=a.attempt_id AND status<>'associated';
 RETURN found_purchase;
END $$;
REVOKE ALL ON FUNCTION app_private.recover_play_attempt(text,text,text,text,text,text,text) FROM PUBLIC,menuminute_app,menuminute_worker;
GRANT EXECUTE ON FUNCTION app_private.recover_play_attempt(text,text,text,text,text,text,text) TO menuminute_billing;
