-- 0118: Tiffin & Home-Chef Hub phase 3, delivery fulfillment mode (ADR 032). A tiffin outlet may offer
-- owner delivery; every other outlet type keeps exactly its current modes. Tiffin delivery orders are
-- created only by the phase 3 booking function (a later migration), never by guest checkout or the POS.
-- Changes:
-- 1. restaurants.fulfillment_valid is widened to allow 'delivery' (non-empty subset of
--    dine_in, pickup, delivery).
-- 2. New CHECK restaurants.delivery_only_tiffin: only outlet_type='tiffin' may list 'delivery'.
--    pickup_only_types (0003) is untouched: takeout and cloud_kitchen stay exactly ['pickup'].
-- 3. orders.fulfillment_mode is plain text with no CHECK (0006), so it already stores 'delivery'; no
--    orders constraint exists to widen.
-- 4. app_private.transition_order (latest body 0013) is redefined so a ready 'delivery' ticket completes
--    to 'collected' exactly like 'pickup' (delivery uses the pickup lifecycle; no new status value).
--    Only the mode list of that one branch changes; dine_in still completes to 'served' only.
-- 5. app_private.reports_kitchen_snapshot (latest body 0041) is redefined to accept p_mode='delivery'.
--    Only the accepted p_mode list changes; 'all','dine_in','pickup' return exactly what they did.
-- Both redefinitions copy the previous body verbatim apart from that list; signature, owner, SECURITY
-- DEFINER, volatility and search_path are unchanged and CREATE OR REPLACE keeps the existing grants
-- (the 0041 REVOKE/GRANT pair is restated identically).
-- Deliberately unchanged: app_private.submit_guest_order and its 0107 wrapper/renamed legacy body
-- (a restaurant asking for 'delivery' still fails with 'Unsupported fulfillment mode'),
-- pos_submit_order and its 0107 wrapper/renamed legacy body (still only dine_in/pickup),
-- provision_organization and manage_organization (they store the caller's mode list and rely on the
-- restaurants CHECKs above), and every read that only echoes fulfillment_mode.
-- Rollback: first confirm no row uses delivery
--   (SELECT 1 FROM restaurants WHERE 'delivery'=ANY(fulfillment_modes);
--    SELECT 1 FROM orders WHERE fulfillment_mode='delivery'), then restore the previous function bodies
-- by re-running the CREATE OR REPLACE of app_private.transition_order from 0013 and the definition of
-- app_private.reports_kitchen_snapshot from 0041 (as CREATE OR REPLACE, with its REVOKE/GRANT), then
-- ALTER TABLE restaurants DROP CONSTRAINT delivery_only_tiffin; DROP CONSTRAINT fulfillment_valid and
-- re-add it with the 0003 definition:
--   CHECK(cardinality(fulfillment_modes)>0 AND fulfillment_modes <@ ARRAY['dine_in','pickup']::text[]).
-- Never re-narrow while any delivery row exists. The migration writes no data.

ALTER TABLE restaurants DROP CONSTRAINT fulfillment_valid;
ALTER TABLE restaurants ADD CONSTRAINT fulfillment_valid
  CHECK(cardinality(fulfillment_modes)>0 AND fulfillment_modes <@ ARRAY['dine_in','pickup','delivery']::text[]);
ALTER TABLE restaurants ADD CONSTRAINT delivery_only_tiffin
  CHECK(outlet_type='tiffin' OR NOT ('delivery'=ANY(fulfillment_modes)));

-- Delivery follows the pickup lifecycle: ready -> collected (copied from 0013; mode list widened only).
CREATE OR REPLACE FUNCTION app_private.transition_order(p_outlet text,p_order text,p_target text,
 p_expected integer,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v orders%ROWTYPE; v_org text; v_permission text;
BEGIN
 v_permission:=CASE WHEN p_target='preparing' THEN 'orders.prepare'
 WHEN p_target IN ('ready','served','collected') THEN 'orders.complete'
 WHEN p_target IN ('rejected','cancelled') THEN 'orders.cancel' ELSE 'orders.accept' END;
 IF current_setting('app.outlet_id',true) IS DISTINCT FROM p_outlet
 OR NOT app_private.can_outlet(p_outlet,v_permission) THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 SELECT * INTO v FROM orders WHERE id=p_order AND restaurant_id=p_outlet FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Order unavailable' USING ERRCODE='22023'; END IF;
 SELECT organization_id INTO v_org FROM restaurants WHERE id=p_outlet;
 IF v.status='pending' AND v.expires_at<=clock_timestamp() THEN
  UPDATE orders SET status='expired',version=version+1,updated_at=clock_timestamp() WHERE id=v.id;
  INSERT INTO order_status_events(id,order_id,restaurant_id,from_status,to_status,status,note,actor_type)
  VALUES(gen_random_uuid()::text,v.id,p_outlet,'pending','expired','expired','Acceptance window elapsed','system');
  INSERT INTO outbox_events(id,organization_id,outlet_id,type,schema_version,aggregate_version,payload)
  VALUES(gen_random_uuid()::text,v_org,p_outlet,'order.status_changed',1,v.version+1,
    jsonb_build_object('orderId',v.id,'fromStatus','pending','toStatus','expired'));
  RETURN jsonb_build_object('expired',true,'currentStatus','expired');
 END IF;
 IF v.version<>p_expected THEN RAISE EXCEPTION 'Stale order version' USING ERRCODE='40001'; END IF;
 IF p_target='ready' AND EXISTS(SELECT 1 FROM kitchen_work WHERE order_id=v.id) THEN
   RAISE EXCEPTION 'Kitchen Pro expeditor release required' USING ERRCODE='42501'; END IF;
 IF NOT ((v.status='pending' AND p_target IN ('accepted','rejected'))
  OR (v.status='accepted' AND p_target IN ('preparing','cancelled'))
  OR (v.status='preparing' AND p_target IN ('ready','cancelled'))
  OR (v.status='ready' AND (p_target='cancelled' OR
    (v.fulfillment_mode IN ('pickup','delivery') AND p_target='collected') OR
    (v.fulfillment_mode='dine_in' AND p_target='served')))) THEN
  RAISE EXCEPTION 'Invalid order transition' USING ERRCODE='22023'; END IF;
 UPDATE orders SET status=p_target,version=v.version+1,updated_at=clock_timestamp(),
 rejection_reason=CASE WHEN p_target IN ('rejected','cancelled') THEN NULLIF(p_reason,'') ELSE rejection_reason END
 WHERE id=v.id AND restaurant_id=p_outlet AND version=p_expected AND status=v.status;
 IF NOT FOUND THEN RAISE EXCEPTION 'Stale order version' USING ERRCODE='40001'; END IF;
 INSERT INTO order_status_events(id,order_id,restaurant_id,from_status,to_status,status,note,actor_type,actor_id)
 VALUES(gen_random_uuid()::text,v.id,p_outlet,v.status,p_target,p_target,
 COALESCE(NULLIF(p_reason,''),'Status updated to '||p_target),'staff',current_setting('app.actor_id',true));
 INSERT INTO outbox_events(id,organization_id,outlet_id,type,schema_version,aggregate_version,payload)
 VALUES(gen_random_uuid()::text,v_org,p_outlet,'order.status_changed',1,v.version+1,
 jsonb_build_object('orderId',v.id,'fromStatus',v.status,'toStatus',p_target));
 RETURN jsonb_build_object('success',true,'orderId',v.id,'previousStatus',v.status,
 'currentStatus',p_target,'version',v.version+1);
END $$;

-- Kitchen reporting accepts a delivery filter (copied from 0041; accepted p_mode list widened only).
CREATE OR REPLACE FUNCTION app_private.reports_kitchen_snapshot(p_outlet text,p_from date,p_to date,p_mode text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_timezone text;
BEGIN
 IF current_setting('app.outlet_id',true) IS DISTINCT FROM p_outlet OR
   NOT app_private.can_outlet(p_outlet,'orders.read') OR p_from IS NULL OR p_to IS NULL OR
   p_to<p_from OR p_to-p_from>366 OR p_mode NOT IN ('all','dine_in','pickup','delivery')
 THEN RAISE EXCEPTION 'Invalid kitchen reporting scope' USING ERRCODE='42501'; END IF;
 IF NOT app_private.can_outlet(p_outlet,'outlet.manage') THEN
   RETURN jsonb_build_object('available',false);
 END IF;
 SELECT timezone INTO v_timezone FROM restaurants WHERE id=p_outlet AND is_active;
 IF v_timezone IS NULL THEN RAISE EXCEPTION 'Outlet unavailable' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object(
  'available',true,
  'totalTickets',(
    SELECT count(DISTINCT w.order_id)::int FROM kitchen_work w JOIN orders o
      ON o.id=w.order_id AND o.restaurant_id=w.outlet_id
    WHERE w.outlet_id=p_outlet AND w.status='complete'
      AND (w.created_at AT TIME ZONE v_timezone)::date BETWEEN p_from AND p_to
      AND (p_mode='all' OR o.fulfillment_mode=p_mode)
  ),
  'summary',COALESCE((
    SELECT row_to_json(q)::jsonb FROM (
      SELECT count(*)::int work_units,
        COALESCE(round(avg(extract(epoch FROM (w.updated_at-w.created_at))/60.0)::numeric,1),0) avg_prep,
        COALESCE(round((percentile_cont(0.5) WITHIN GROUP
          (ORDER BY extract(epoch FROM (w.updated_at-w.created_at))/60.0))::numeric,1),0) median_prep,
        count(*) FILTER (WHERE extract(epoch FROM (w.updated_at-w.created_at))<720)::int fast_count,
        count(*) FILTER (WHERE extract(epoch FROM (w.updated_at-w.created_at))>=720 AND extract(epoch FROM (w.updated_at-w.created_at))<=1320)::int standard_count,
        count(*) FILTER (WHERE extract(epoch FROM (w.updated_at-w.created_at))>1320)::int delayed_count
      FROM kitchen_work w JOIN orders o ON o.id=w.order_id AND o.restaurant_id=w.outlet_id
      WHERE w.outlet_id=p_outlet AND w.status='complete'
       AND (w.created_at AT TIME ZONE v_timezone)::date BETWEEN p_from AND p_to
       AND (p_mode='all' OR o.fulfillment_mode=p_mode)
    ) q
  ),'{}'::jsonb),
  'stations',COALESCE((
    SELECT jsonb_agg(jsonb_build_object('stationId',q.station_id,'stationName',q.name,
      'ticketsHandled',q.work_units,'avgPrepMinutes',q.avg_minutes) ORDER BY q.name)
    FROM (
      SELECT w.station_id,COALESCE(s.name,'Former station') name,count(*)::int work_units,
       round(avg(extract(epoch FROM (w.updated_at-w.created_at))/60.0)::numeric,1) avg_minutes
      FROM kitchen_work w JOIN orders o ON o.id=w.order_id AND o.restaurant_id=w.outlet_id
       LEFT JOIN kitchen_stations s ON s.id=w.station_id AND s.outlet_id=w.outlet_id
      WHERE w.outlet_id=p_outlet AND w.status='complete'
       AND (w.created_at AT TIME ZONE v_timezone)::date BETWEEN p_from AND p_to
       AND (p_mode='all' OR o.fulfillment_mode=p_mode)
      GROUP BY w.station_id,s.name
    ) q
  ),'[]'::jsonb),
  'hourlyBottlenecks',COALESCE((
    SELECT jsonb_agg(jsonb_build_object('hour',q.hr,'label',lpad(q.hr::text,2,'0')||':00',
      'ticketCount',q.ticket_count,'avgPrepMinutes',q.avg_minutes) ORDER BY q.hr)
    FROM (
      SELECT extract(hour from (w.created_at AT TIME ZONE v_timezone))::int hr,
        count(DISTINCT w.order_id)::int ticket_count,
        round(avg(extract(epoch FROM (w.updated_at-w.created_at))/60.0)::numeric,1) avg_minutes
      FROM kitchen_work w JOIN orders o ON o.id=w.order_id AND o.restaurant_id=w.outlet_id
      WHERE w.outlet_id=p_outlet AND w.status='complete'
       AND (w.created_at AT TIME ZONE v_timezone)::date BETWEEN p_from AND p_to
       AND (p_mode='all' OR o.fulfillment_mode=p_mode)
      GROUP BY hr
    ) q
  ),'[]'::jsonb)
 );
END $$;
REVOKE ALL ON FUNCTION app_private.reports_kitchen_snapshot(text,date,date,text) FROM PUBLIC,menuminute_worker;
GRANT EXECUTE ON FUNCTION app_private.reports_kitchen_snapshot(text,date,date,text) TO menuminute_app;
