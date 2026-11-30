-- Durable attribution established before the Play purchase sheet opens.
-- Retain the mapping across retries, long pending purchases and AUTH_SECRET rotation.
CREATE TABLE app_private.play_checkout_attribution (
 organization_id text NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
 product_key text NOT NULL CHECK(product_key IN ('ordering','kitchen_pro')),
 obfuscated_account_id text NOT NULL CHECK(obfuscated_account_id ~ '^[a-f0-9]{64}$'),
 play_product_id text NOT NULL CHECK(length(play_product_id) BETWEEN 1 AND 200),
 base_plan_id text NOT NULL CHECK(length(base_plan_id) BETWEEN 1 AND 200),
 initiated_by text REFERENCES users(id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 last_requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,product_key),
 UNIQUE(obfuscated_account_id,product_key)
);
REVOKE ALL ON app_private.play_checkout_attribution FROM PUBLIC,menuminute_app,menuminute_worker,menuminute_billing;

CREATE FUNCTION app_private.prepare_play_checkout(p_org text,p_product text,p_binding text,p_sku text,p_plan text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE binding text; actor text:=nullif(current_setting('app.actor_id',true),'');
BEGIN
 IF actor IS NULL OR NOT app_private.org_admin(p_org,true,false)
   OR p_product NOT IN ('ordering','kitchen_pro') OR p_binding !~ '^[a-f0-9]{64}$'
 THEN RAISE EXCEPTION 'Invalid checkout attribution' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM organizations WHERE id=p_org AND is_active)
 THEN RAISE EXCEPTION 'Organization unavailable' USING ERRCODE='42501'; END IF;
 INSERT INTO app_private.play_checkout_attribution(organization_id,product_key,obfuscated_account_id,play_product_id,base_plan_id,initiated_by)
 VALUES(p_org,p_product,p_binding,p_sku,p_plan,actor)
 ON CONFLICT(organization_id,product_key) DO UPDATE SET last_requested_at=clock_timestamp(),
 initiated_by=COALESCE(play_checkout_attribution.initiated_by,excluded.initiated_by)
 WHERE play_checkout_attribution.play_product_id=excluded.play_product_id
 AND play_checkout_attribution.base_plan_id=excluded.base_plan_id
 RETURNING obfuscated_account_id INTO binding;
 IF binding IS NULL THEN RAISE EXCEPTION 'Checkout catalog changed; operator review required' USING ERRCODE='22023'; END IF;
 RETURN binding;
END $$;
REVOKE ALL ON FUNCTION app_private.prepare_play_checkout(text,text,text,text,text) FROM PUBLIC,menuminute_worker,menuminute_billing;
GRANT EXECUTE ON FUNCTION app_private.prepare_play_checkout(text,text,text,text,text) TO menuminute_app;

-- Only the isolated billing identity can attribute a Google-verified new token.
-- Never guess by email, current outlet, or token supplied by a client.
CREATE FUNCTION app_private.recover_play_purchase(p_token text,p_binding text,p_product text,p_sku text,p_plan text,p_expected_org text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a app_private.play_checkout_attribution%ROWTYPE; p app_private.play_purchases%ROWTYPE;
BEGIN
 IF p_token IS NULL OR length(p_token) NOT BETWEEN 16 AND 4096
 OR p_binding IS NULL OR p_binding !~ '^[a-f0-9]{64}$'
 OR p_product NOT IN ('ordering','kitchen_pro') THEN RETURN NULL; END IF;
 SELECT * INTO a FROM app_private.play_checkout_attribution
 WHERE obfuscated_account_id=p_binding AND product_key=p_product
 AND play_product_id=p_sku AND base_plan_id=p_plan
 AND (p_expected_org IS NULL OR organization_id=p_expected_org);
 IF NOT FOUND OR a.initiated_by IS NULL OR NOT EXISTS(SELECT 1 FROM organizations WHERE id=a.organization_id AND is_active)
 THEN RETURN NULL; END IF;
 PERFORM 1 FROM organizations WHERE id=a.organization_id AND is_active FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 INSERT INTO app_private.play_purchases(purchase_token,organization_id,product_key,created_by)
 VALUES(p_token,a.organization_id,a.product_key,a.initiated_by)
 ON CONFLICT(purchase_token) DO NOTHING;
 SELECT * INTO p FROM app_private.play_purchases WHERE purchase_token=p_token;
 IF p.organization_id IS DISTINCT FROM a.organization_id OR p.product_key IS DISTINCT FROM a.product_key
 THEN RAISE EXCEPTION 'Purchase already belongs to another organization' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('organizationId',p.organization_id,'product',p.product_key,'state',p.state);
END $$;
REVOKE ALL ON FUNCTION app_private.recover_play_purchase(text,text,text,text,text,text) FROM PUBLIC,menuminute_app,menuminute_worker;
GRANT EXECUTE ON FUNCTION app_private.recover_play_purchase(text,text,text,text,text,text) TO menuminute_billing;
