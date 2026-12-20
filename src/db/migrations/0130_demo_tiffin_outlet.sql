-- 0130: Public Tiffin demo outlet (ADR 033; owner-approved 2026-12-04, see AGENTS.md "Public demo exception").
-- A SECOND fixed demo tenant: organization org-demo-tiffin, outlet demo-tiffin, public id
-- demo-annapurna-home-kitchen-tiffin, owned by the same shared demo-owner. This migration adds two functions and
-- changes no table, constraint, grant or existing function (reset_demo_outlet and every phase 1-4 function are
-- untouched).
-- * app_private.provision_demo_tiffin() — MIGRATION OWNER ONLY (operator script, never web/worker/billing/CI):
--   requires the outlet to exist, be outlet_type='tiffin' and be flagged is_demo_data, publishes it and grants
--   ordering.new for ten years to org-demo-tiffin ONLY (a deliberate demo-only bypass of the normal grant
--   control plane, like provision_demo_ops in 0060).
-- * app_private.reset_demo_tiffin_outlet(jsonb) — executable by menuminute_worker ONLY. Hardcoded to the demo ids;
--   refuses unless the outlet is flagged is_demo_data. In one transaction it deletes visitor runtime state
--   (tiffin bookings, their orders, items, status events, outbox events and the worker's consumer receipts,
--   share links, date overrides), restores the baseline slots, combos (items and add-ons), weekly menu and
--   delivery areas, and seeds sample bookings through tiffin_book_at (the real booking path, with an injected
--   clock so future dates are accepted). It never touches the immutable ledger, audit trail, AI spend,
--   identity/sessions, entitlements or billing. Tiffin customers, subscriptions and the ledger are NOT part of
--   the demo (the ledger is append-only and cannot be reset): the request guard blocks those routes and this
--   function raises if the demo outlet ever holds any.
-- Rollback: DROP FUNCTION app_private.reset_demo_tiffin_outlet(jsonb), app_private.provision_demo_tiffin(). Data it
-- wrote stays in the phase 1-3 tables and is removed by deleting the demo tiffin outlet's rows.

CREATE OR REPLACE FUNCTION app_private.provision_demo_tiffin() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
  o CONSTANT text := 'demo-tiffin';
  org CONSTANT text := 'org-demo-tiffin';
  grants integer := 0;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM restaurants WHERE id=o AND organization_id=org AND is_demo_data AND outlet_type='tiffin') THEN
    RAISE EXCEPTION 'Demo tiffin outlet is not provisioned' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('demo-tiffin-provision',0));
  UPDATE restaurants SET is_published=true,fulfillment_modes=ARRAY['pickup','delivery']::text[] WHERE id=o;
  IF NOT EXISTS(SELECT 1 FROM entitlement_grants WHERE organization_id=org AND capability='ordering.new'
      AND revoked_at IS NULL AND starts_at<=clock_timestamp() AND ends_at>clock_timestamp()+interval '1 year') THEN
    INSERT INTO entitlement_grants(id,organization_id,capability,billing_currency,starts_at,ends_at,operator,reason,request_key)
    VALUES(gen_random_uuid()::text,org,'ordering.new','INR',clock_timestamp()-interval '1 minute',
      clock_timestamp()+interval '10 years','demo','Public Tiffin demo tenant (owner-approved exception, AGENTS.md)',
      'demo-tiffin-ordering-grant-v1-'||gen_random_uuid()::text);
    grants:=grants+1;
  END IF;
  RETURN jsonb_build_object('grants',grants);
END $$;
REVOKE ALL ON FUNCTION app_private.provision_demo_tiffin() FROM PUBLIC,menuminute_app,menuminute_worker,menuminute_billing;

CREATE OR REPLACE FUNCTION app_private.reset_demo_tiffin_outlet(p_baseline jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
  o CONSTANT text := 'demo-tiffin';
  org CONSTANT text := 'org-demo-tiffin';
  token CONSTANT text := 'demo-annapurna-home-kitchen-tiffin';
  r restaurants%ROWTYPE;
  x jsonb; y jsonb; slot_id text; week_id text; today date;
  counts jsonb := '{}'::jsonb; n bigint; seeded integer := 0;
  payload jsonb; lines jsonb; unit bigint; total bigint; b jsonb; booked jsonb;
BEGIN
  IF p_baseline IS NULL OR jsonb_typeof(p_baseline->'slots') IS DISTINCT FROM 'array'
     OR jsonb_typeof(p_baseline->'combos') IS DISTINCT FROM 'array'
     OR jsonb_typeof(p_baseline->'week') IS DISTINCT FROM 'array'
     OR jsonb_typeof(p_baseline->'areas') IS DISTINCT FROM 'array'
     OR jsonb_typeof(p_baseline->'bookings') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid demo tiffin baseline' USING ERRCODE='22023';
  END IF;
  IF octet_length(p_baseline::text) > 200000 THEN
    RAISE EXCEPTION 'Demo tiffin baseline too large' USING ERRCODE='22023';
  END IF;
  SELECT * INTO r FROM restaurants WHERE id=o AND organization_id=org AND is_demo_data AND outlet_type='tiffin';
  IF NOT FOUND THEN RAISE EXCEPTION 'Demo tiffin outlet is not provisioned' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('demo-tiffin-reset',0));
  -- Customers, subscriptions and the append-only ledger are excluded from the demo: fail loudly, never delete.
  IF EXISTS(SELECT 1 FROM tiffin_customers WHERE organization_id=org AND outlet_id=o)
     OR EXISTS(SELECT 1 FROM tiffin_ledger_entries WHERE organization_id=org AND outlet_id=o) THEN
    RAISE EXCEPTION 'Demo tiffin outlet must not hold customers or ledger entries' USING ERRCODE='42501';
  END IF;

  -- Visitor runtime state, children before parents.
  DELETE FROM tiffin_share_links WHERE organization_id=org AND outlet_id=o;
  DELETE FROM tiffin_bookings WHERE organization_id=org AND outlet_id=o; GET DIAGNOSTICS n=ROW_COUNT;
  counts:=counts||jsonb_build_object('bookings',n);
  DELETE FROM order_status_events WHERE restaurant_id=o;
  DELETE FROM order_items WHERE restaurant_id=o;
  DELETE FROM orders WHERE restaurant_id=o; GET DIAGNOSTICS n=ROW_COUNT;
  counts:=counts||jsonb_build_object('orders',n);
  -- Lock the demo events (waits for any in-flight consumer commit), drop the worker idempotency receipts that
  -- reference them, then the events (same pattern as reset_demo_outlet, migration 0077).
  PERFORM 1 FROM outbox_events WHERE outlet_id=o OR organization_id=org ORDER BY id FOR UPDATE;
  DELETE FROM consumer_receipts WHERE event_id IN (SELECT id FROM outbox_events WHERE outlet_id=o OR organization_id=org);
  DELETE FROM outbox_events WHERE outlet_id=o OR organization_id=org;

  -- Baseline configuration: slots cascade to weekly menus and date overrides, combos to items and add-ons.
  DELETE FROM tiffin_slots WHERE organization_id=org AND outlet_id=o;
  DELETE FROM tiffin_combos WHERE organization_id=org AND outlet_id=o;
  DELETE FROM tiffin_areas WHERE organization_id=org AND outlet_id=o;

  FOR x IN SELECT * FROM jsonb_array_elements(p_baseline->'slots') LOOP
    INSERT INTO tiffin_slots(id,organization_id,outlet_id,kind,start_minute,end_minute,cutoff_minutes_before,capacity,enabled)
    VALUES(x->>'id',org,o,x->>'kind',(x->>'startMinute')::integer,(x->>'endMinute')::integer,
      (x->>'cutoffMinutesBefore')::integer,NULLIF(x->>'capacity','')::integer,true);
  END LOOP;
  FOR x IN SELECT * FROM jsonb_array_elements(p_baseline->'combos') LOOP
    INSERT INTO tiffin_combos(id,organization_id,outlet_id,name,description,price_minor,currency)
    VALUES(x->>'id',org,o,x->>'name',COALESCE(x->>'description',''),(x->>'priceMinor')::bigint,r.currency);
    INSERT INTO tiffin_combo_items(organization_id,outlet_id,combo_id,label,quantity,created_at)
    SELECT org,o,x->>'id',i->>'label',(i->>'quantity')::integer,clock_timestamp()+make_interval(secs=>ord)
    FROM jsonb_array_elements(x->'items') WITH ORDINALITY t(i,ord);
    INSERT INTO tiffin_combo_addons(id,organization_id,outlet_id,combo_id,label,price_minor)
    SELECT a->>'id',org,o,x->>'id',a->>'label',(a->>'priceMinor')::bigint
    FROM jsonb_array_elements(x->'addons') t(a);
  END LOOP;
  FOR x IN SELECT * FROM jsonb_array_elements(p_baseline->'week') LOOP
    SELECT id INTO slot_id FROM tiffin_slots WHERE organization_id=org AND outlet_id=o AND kind=x->>'slot';
    IF slot_id IS NULL THEN RAISE EXCEPTION 'Invalid demo tiffin baseline' USING ERRCODE='22023'; END IF;
    INSERT INTO tiffin_week_menus(organization_id,outlet_id,slot_id,weekday)
    VALUES(org,o,slot_id,(x->>'weekday')::smallint) RETURNING id INTO week_id;
    INSERT INTO tiffin_week_menu_combos(organization_id,outlet_id,week_menu_id,combo_id,sort_order)
    SELECT org,o,week_id,c#>>'{}',(ord-1)::integer FROM jsonb_array_elements(x->'comboIds') WITH ORDINALITY t(c,ord);
  END LOOP;
  FOR x IN SELECT * FROM jsonb_array_elements(p_baseline->'areas') LOOP
    INSERT INTO tiffin_areas(id,organization_id,outlet_id,name) VALUES(x->>'id',org,o,x->>'name');
  END LOOP;

  -- Public identity of the outlet.
  IF jsonb_typeof(p_baseline->'outlet')='object' THEN
    UPDATE restaurants SET name=COALESCE(p_baseline->'outlet'->>'name',name),
      description=COALESCE(p_baseline->'outlet'->>'description',description),
      city=COALESCE(p_baseline->'outlet'->>'city',city),is_published=true,
      fulfillment_modes=ARRAY['pickup','delivery']::text[]
    WHERE id=o;
  END IF;

  -- Sample bookings through the real booking function. The injected clock is three days back so every future
  -- date is inside the window and before its cutoff; the total is priced here exactly as tiffin_book_at will.
  today:=(clock_timestamp() AT TIME ZONE r.timezone)::date;
  FOR b IN SELECT * FROM jsonb_array_elements(p_baseline->'bookings') LOOP
    SELECT c.price_minor+COALESCE((SELECT sum(a.price_minor) FROM tiffin_combo_addons a
        WHERE a.organization_id=org AND a.outlet_id=o AND a.combo_id=c.id
          AND a.id IN (SELECT jsonb_array_elements_text(b->'addonIds'))),0)
      INTO unit FROM tiffin_combos c WHERE c.organization_id=org AND c.outlet_id=o AND c.id=b->>'comboId';
    IF unit IS NULL THEN RAISE EXCEPTION 'Invalid demo tiffin baseline' USING ERRCODE='22023'; END IF;
    total:=unit*(b->>'quantity')::bigint;
    payload:=jsonb_build_object('clientSubmissionKey','demo-tiffin-'||gen_random_uuid()::text,
      'localDate',(today+(b->>'dayOffset')::integer)::text,'slotKind',b->>'slot','fulfillmentMode',b->>'mode',
      'lines',jsonb_build_array(jsonb_build_object('comboId',b->>'comboId','addonIds',b->'addonIds',
        'quantity',(b->>'quantity')::integer)),
      'quotedTotalMinor',total::text,'customerName',b->>'name','customerPhone',b->>'phone');
    IF b->>'mode'='delivery' THEN
      payload:=payload||jsonb_build_object('deliveryAreaId',b->>'areaId','deliveryAddress',b->>'address');
      IF b ? 'deliveryNotes' THEN payload:=payload||jsonb_build_object('deliveryNotes',b->>'deliveryNotes'); END IF;
    END IF;
    IF b ? 'notes' THEN payload:=payload||jsonb_build_object('notes',b->>'notes'); END IF;
    payload:=payload||jsonb_build_object('requestHash',encode(sha256(convert_to(payload::text,'UTF8')),'hex'));
    booked:=app_private.tiffin_book_at(token,payload,clock_timestamp()-interval '3 days');
    IF b->>'status'='accepted' THEN
      UPDATE orders SET status='accepted',version=version+1,updated_at=clock_timestamp()
      WHERE id=booked->>'orderId' AND restaurant_id=o;
      INSERT INTO order_status_events(id,order_id,restaurant_id,from_status,to_status,status,note,actor_type)
      VALUES(gen_random_uuid()::text,booked->>'orderId',o,'pending','accepted','accepted','Sample order accepted','system');
    END IF;
    seeded:=seeded+1;
  END LOOP;
  counts:=counts||jsonb_build_object('seededBookings',seeded);
  RETURN counts;
END $$;
REVOKE ALL ON FUNCTION app_private.reset_demo_tiffin_outlet(jsonb) FROM PUBLIC,menuminute_app,menuminute_billing;
GRANT EXECUTE ON FUNCTION app_private.reset_demo_tiffin_outlet(jsonb) TO menuminute_worker;
