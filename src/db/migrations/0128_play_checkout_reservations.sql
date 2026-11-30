-- Shared organization-row checkout lock prevents concurrent Play intents and
-- web checkout reservations. A provider sheet is not an entitlement.
CREATE TABLE app_private.play_checkout_reservations (
 organization_id text PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
 product_key text NOT NULL CHECK(product_key IN ('ordering','kitchen_pro')),
 attempt_id text NOT NULL UNIQUE,
 initiated_by text REFERENCES users(id) ON DELETE SET NULL,
 expires_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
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
      AND (p_product='ordering' OR p.product_key='kitchen_pro'
        OR p.state IN ('registered','pending','conflict','on_hold','paused'))
      AND ((p.state IN ('registered','pending','conflict','on_hold','paused'))
        OR (p.state IN ('active','grace') AND (p.expiry_time IS NULL OR p.expiry_time>clock_timestamp()))
        OR (p.state='canceled' AND p.expiry_time>clock_timestamp())))
  THEN RETURN 'play'; END IF;
  -- Kitchen Pro may be bought over an Ordering entitlement; only a live Kitchen entitlement blocks it.
  IF EXISTS(SELECT 1 FROM app_private.play_checkout_reservations c WHERE c.organization_id=p_org
      AND c.expires_at>clock_timestamp()) THEN RETURN 'checkout_in_progress'; END IF;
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
      AND c.expires_at>clock_timestamp()))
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
    AND i.status='creating' AND i.started_at>clock_timestamp()-interval '2 minutes')
 THEN RETURN jsonb_build_object('blocker','razorpay'); END IF;
 reason:=app_private.play_checkout_blocker(p_org,p_product);
 IF reason IS NOT NULL THEN RETURN jsonb_build_object('blocker',reason); END IF;
 binding:=app_private.prepare_play_checkout(p_org,p_product,p_binding,p_sku,p_plan);
 INSERT INTO app_private.play_checkout_reservations(organization_id,product_key,attempt_id,initiated_by,expires_at)
 VALUES(p_org,p_product,attempt,nullif(current_setting('app.actor_id',true),''),clock_timestamp()+interval '30 minutes')
 ON CONFLICT(organization_id) DO UPDATE SET product_key=excluded.product_key,attempt_id=excluded.attempt_id,
 initiated_by=excluded.initiated_by,expires_at=excluded.expires_at,created_at=clock_timestamp();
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
 DELETE FROM app_private.play_checkout_reservations WHERE organization_id=p_org AND attempt_id=p_attempt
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
 THEN RETURN jsonb_build_object('state','in_progress'); END IF;
 RETURN app_private.begin_razorpay_checkout_v1(p_org,p_product);
END $$;
REVOKE ALL ON FUNCTION app_private.begin_razorpay_checkout(text,text) FROM PUBLIC,menuminute_worker,menuminute_billing;
GRANT EXECUTE ON FUNCTION app_private.begin_razorpay_checkout(text,text) TO menuminute_app;

-- A known token replaces the temporary reservation. The durable ledger blocks
-- pending/registered/conflict states regardless of the temporary expiry.
CREATE FUNCTION app_private.play_release_registered_reservation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 DELETE FROM app_private.play_checkout_reservations WHERE organization_id=NEW.organization_id
 AND product_key=NEW.product_key AND created_at<=NEW.created_at;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_private.play_release_registered_reservation() FROM PUBLIC,menuminute_app,menuminute_worker,menuminute_billing;
CREATE TRIGGER play_release_registered_reservation AFTER INSERT ON app_private.play_purchases
 FOR EACH ROW EXECUTE FUNCTION app_private.play_release_registered_reservation();
