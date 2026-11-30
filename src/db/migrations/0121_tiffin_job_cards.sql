-- 0121: Tiffin & Home-Chef Hub phase 3 (Task 6) job-card read model. Adds two read-only functions and
-- changes no table, constraint, grant, RLS setting or existing function (tiffin_book, tiffin_can and the
-- 0120 public week are untouched).
-- * app_private.tiffin_job_card(p_outlet,p_date,p_slot) (menuminute_app only): the owner/staff entry point.
--   It calls tiffin_job_card_at with clock_timestamp().
-- * app_private.tiffin_job_card_at(p_outlet,p_date,p_slot,p_now) (owner only): clock-injected variant used by
--   tests for the exact cutoff boundary, like 0119's tiffin_book_at.
-- Authorization: tiffin_can(p_outlet,'read') FIRST (outlet and organization active, outlet_type='tiffin',
-- app.outlet_id equals the selector, current membership with any outlet grant or an owner/admin role);
-- anything else (unknown, cross-tenant, non-tiffin outlet) raises 42501 'Not allowed'. No table is
-- granted to any runtime role; both functions are SECURITY DEFINER with a pinned search_path.
-- Which bookings count: tiffin_bookings joined to orders for that outlet, local date and slot kind whose
-- ORDER status is pending, accepted, preparing, ready or collected (the 0119 capacity rule).
-- rejected, cancelled and expired orders are excluded from every figure. Pending orders are included in
-- prep (the owner prepares unless rejected), counted in pendingCount and flagged (pending:true) in packing.
-- Totals: prep.combos sum order_items.quantity per combo (order_items.dish_id is the combo id; the name is
-- the booking-time snapshot); prep.dishes sum combo item quantity x line quantity per exact label from the
-- combo's CURRENT tiffin_combo_items (order_items keeps only a text summary, not structured items; editing a
-- combo after booking changes later dish totals, never the combo counts); prep.addons sum the line quantity
-- per add-on label from the order line's snapshotted selected_options. Totals are computed over ALL counted
-- bookings; only the packing and route row lists are capped at 500 bookings (lowest order numbers first) and
-- then truncated=true with bookingCount carrying the true figure, so nothing is dropped silently.
-- locked = p_now >= cutoff, with the same instant as tiffin_book_at (0119 step 5) and the 0120 cutoffAt:
-- ((date + start_minute) local) AT TIME ZONE timezone - cutoff_minutes_before, a real DST-correct instant.
-- Route (customer phone, address, notes) is private data: it is built only when the organization holds the
-- ordering.new entitlement (or is a community edition) AND the caller can read orders (orders.read:
-- owner, admin, manager, service, kitchen); otherwise route is null with routeLocked (entitlement) or
-- routeRestricted (role) set. Prep and packing stay available on the Free plan.
-- Payment: orders already carry payment_status (unpaid|paid|voided) and total_minor. amountDueMinor is the
-- order total as a decimal string, or '0' when payment_status='paid'; paymentStatus is passed through.
-- Rollback: DROP FUNCTION app_private.tiffin_job_card(text,date,text), app_private.tiffin_job_card_core(text,text,date,text,timestamptz,boolean),
-- app_private.tiffin_job_card_at(text,date,text,timestamptz). Nothing else is changed.

-- Authorization-free builder shared with the 0123 share-link reader (owner only: no runtime role can call it).
CREATE FUNCTION app_private.tiffin_job_card_core(p_org text,p_outlet text,p_date date,p_slot text,p_now timestamptz,p_route boolean)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
 c_live constant text[]:=ARRAY['pending','accepted','preparing','ready','collected'];
 c_cap constant integer:=500;
 v_org text:=p_org; v_tz text; s tiffin_slots%ROWTYPE; v_cutoff timestamptz;
 v_ids text[]; v_cap_ids text[]; v_total bigint; v_pending bigint; v_meals bigint;
 v_combos jsonb; v_dishes jsonb; v_addons jsonb; v_packing jsonb; v_route jsonb; v_stale boolean;

BEGIN
 SELECT timezone INTO v_tz FROM restaurants WHERE id=p_outlet AND organization_id=p_org;
 SELECT * INTO s FROM tiffin_slots WHERE organization_id=v_org AND outlet_id=p_outlet AND kind=p_slot;
 IF NOT FOUND THEN RAISE EXCEPTION 'Slot not configured' USING ERRCODE='22023'; END IF;
 -- Same expression as tiffin_book_at (0119) and tiffin_public_week_at (0120).
 v_cutoff:=((p_date::timestamp+make_interval(mins=>s.start_minute)) AT TIME ZONE v_tz)
  -make_interval(mins=>s.cutoff_minutes_before);

 SELECT COALESCE(array_agg(x.order_id ORDER BY x.order_number,x.order_id),'{}'::text[]),count(*),
  count(*) FILTER (WHERE x.status='pending'),COALESCE(sum(x.meals),0)
 INTO v_ids,v_total,v_pending,v_meals
 FROM (SELECT o.id order_id,o.order_number,o.status,bk.meals
   FROM tiffin_bookings bk JOIN orders o ON o.restaurant_id=bk.outlet_id AND o.id=bk.order_id
   WHERE bk.organization_id=v_org AND bk.outlet_id=p_outlet AND bk.slot_id=s.id AND bk.local_date=p_date
    AND o.status=ANY(c_live)) x;
 v_cap_ids:=v_ids[1:c_cap];

 SELECT COALESCE(jsonb_agg(jsonb_build_object('id',g.id,'name',g.name,'quantity',g.q) ORDER BY g.name,g.id),'[]'::jsonb)
 INTO v_combos
 FROM (SELECT oi.dish_id id,max(oi.item_name) name,sum(oi.quantity) q FROM order_items oi
   WHERE oi.restaurant_id=p_outlet AND oi.order_id=ANY(v_ids) AND oi.dish_id IS NOT NULL GROUP BY oi.dish_id) g;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('label',g.label,'quantity',g.q) ORDER BY g.label),'[]'::jsonb)
 INTO v_dishes
 FROM (SELECT i.label,sum(i.quantity::bigint*oi.quantity) q FROM order_items oi
   JOIN tiffin_combo_items i ON i.organization_id=v_org AND i.outlet_id=p_outlet AND i.combo_id=oi.dish_id
   WHERE oi.restaurant_id=p_outlet AND oi.order_id=ANY(v_ids) GROUP BY i.label) g;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('label',g.label,'quantity',g.q) ORDER BY g.label),'[]'::jsonb)
 INTO v_addons
 FROM (SELECT o.opt->>'optionName' label,sum(oi.quantity) q FROM order_items oi
   CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(oi.selected_options)='array'
     THEN oi.selected_options ELSE '[]'::jsonb END) o(opt)
   WHERE oi.restaurant_id=p_outlet AND oi.order_id=ANY(v_ids) AND o.opt->>'groupId'='addons'
    AND o.opt->>'optionName' IS NOT NULL GROUP BY o.opt->>'optionName') g;

 SELECT COALESCE(jsonb_agg(jsonb_build_object('orderNumber',o.order_number,'customerName',o.customer_name,
   'lines',(SELECT COALESCE(jsonb_agg(jsonb_build_object('comboId',oi.dish_id,'name',oi.item_name,
      'quantity',oi.quantity,'summary',oi.notes,'addons',(SELECT COALESCE(jsonb_agg(a.opt->>'optionName'),'[]'::jsonb)
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(oi.selected_options)='array'
          THEN oi.selected_options ELSE '[]'::jsonb END) a(opt) WHERE a.opt->>'groupId'='addons'))
     ORDER BY oi.item_name,oi.id),'[]'::jsonb) FROM order_items oi WHERE oi.order_id=o.id AND oi.restaurant_id=p_outlet),
   'fulfillmentMode',o.fulfillment_mode,'status',o.status,'pending',o.status='pending','notes',o.notes)
  ORDER BY o.order_number,o.id),'[]'::jsonb)
 INTO v_packing
 FROM orders o WHERE o.restaurant_id=p_outlet AND o.id=ANY(v_cap_ids);

 -- Dish totals read the combo's CURRENT items (order_items keeps only the booked text summary, returned per
 -- packing line). prepStale is true when any counted order's combo was edited after the order was placed, so the
 -- UI can tell the owner to check the booked summaries instead of silently trusting changed dish totals.
 SELECT EXISTS(SELECT 1 FROM order_items oi JOIN orders o ON o.restaurant_id=oi.restaurant_id AND o.id=oi.order_id
   JOIN tiffin_combos c ON c.organization_id=v_org AND c.outlet_id=p_outlet AND c.id=oi.dish_id
   WHERE oi.restaurant_id=p_outlet AND oi.order_id=ANY(v_ids) AND c.updated_at>o.created_at) INTO v_stale;

 IF p_route THEN
  SELECT COALESCE(jsonb_agg(jsonb_build_object('areaName',g.area_name,'stops',g.stops)
    ORDER BY g.area_name IS NULL,lower(g.area_name),g.area_id),'[]'::jsonb)
  INTO v_route
  FROM (SELECT a.id area_id,a.name area_name,
     jsonb_agg(jsonb_build_object('orderNumber',o.order_number,'customerName',o.customer_name,
      'customerPhone',o.customer_phone,'address',bk.delivery_address,'notes',bk.delivery_notes,
      'amountDueMinor',CASE WHEN o.payment_status='paid' THEN '0' ELSE o.total_minor::text END,
      'paymentStatus',o.payment_status) ORDER BY o.order_number,o.id) stops
    FROM tiffin_bookings bk JOIN orders o ON o.restaurant_id=bk.outlet_id AND o.id=bk.order_id
    LEFT JOIN tiffin_areas a ON a.organization_id=bk.organization_id AND a.outlet_id=bk.outlet_id
     AND a.id=bk.delivery_area_id
    WHERE bk.organization_id=v_org AND bk.outlet_id=p_outlet AND o.id=ANY(v_cap_ids)
     AND o.fulfillment_mode='delivery'
    GROUP BY a.id,a.name) g;
 END IF;

 RETURN jsonb_build_object('date',p_date::text,'slotKind',p_slot,'locked',p_now>=v_cutoff,
  'cutoffAt',to_char(v_cutoff AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  'pendingCount',v_pending,'meals',v_meals,'bookingCount',v_total,'truncated',v_total>c_cap,'prepStale',v_stale,
  'prep',jsonb_build_object('combos',v_combos,'dishes',v_dishes,'addons',v_addons),
  'packing',v_packing,'route',v_route);
END $$;

CREATE FUNCTION app_private.tiffin_job_card_at(p_outlet text,p_date date,p_slot text,p_now timestamptz)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_org text; v_entitled boolean; v_can_orders boolean;
BEGIN
 IF NOT app_private.tiffin_can(p_outlet,'read') THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE='42501'; END IF;
 IF p_date IS NULL OR p_now IS NULL OR p_slot IS NULL OR p_slot NOT IN ('lunch','dinner') THEN
  RAISE EXCEPTION 'Invalid job card' USING ERRCODE='22023'; END IF;
 SELECT organization_id INTO v_org FROM restaurants WHERE id=p_outlet;
 v_entitled:=app_private.entitlement_allowed(v_org,'ordering.new') OR app_private.is_community_edition();
 v_can_orders:=app_private.can_outlet(p_outlet,'orders.read');
 RETURN app_private.tiffin_job_card_core(v_org,p_outlet,p_date,p_slot,p_now,v_entitled AND v_can_orders)
  || jsonb_build_object('routeLocked',NOT v_entitled,'routeRestricted',v_entitled AND NOT v_can_orders);
END $$;

CREATE FUNCTION app_private.tiffin_job_card(p_outlet text,p_date date,p_slot text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 RETURN app_private.tiffin_job_card_at(p_outlet,p_date,p_slot,clock_timestamp());
END $$;

REVOKE ALL ON FUNCTION app_private.tiffin_job_card_core(text,text,date,text,timestamptz,boolean),
 app_private.tiffin_job_card_at(text,date,text,timestamptz),
 app_private.tiffin_job_card(text,date,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.tiffin_job_card(text,date,text) TO menuminute_app;
