-- 0125: Tiffin & Home-Chef Hub phase 4 (Task 4-7) subscriptions, skips, pauses, the meal materializer and the
-- subscriber private-link functions. Adds three RLS-locked tables, two nullable columns on tiffin_bookings and
-- SECURITY DEFINER functions. It does NOT redefine tiffin_book/tiffin_book_at, submit_guest_order or any earlier
-- function: the materializer repeats the order-write segment of tiffin_book_at (0119 steps 5-10) so guest booking
-- stays byte-for-byte unchanged. Lock order is the 0119 order: organization FOR KEY SHARE, restaurant FOR SHARE,
-- a per-meal advisory lock, the slot-day advisory lock, the order counter, then the sales-tax advisory lock.
-- Model: tiffin_subscriptions (customer, slot kind, weekdays 0=Sunday..6, one combo + add-ons, quantity, start/end
-- dates, pickup|delivery, paused, status active|ended); tiffin_subscription_skips (one row per skipped date);
-- tiffin_subscription_meals (one row per subscription and date, the idempotency anchor: PRIMARY KEY
-- (subscription_id,local_date); status booked|skipped, links the booking, order and deduction entry).
-- Materializer (app_private.tiffin_materialize, menuminute_worker only): for each active, unpaused subscription of
-- an active tiffin outlet that holds the Ordering entitlement, for each date in the next p_horizon days (outlet-local)
-- that matches the weekday pattern, is not skipped, is offered by the weekly menu/overrides and is before the slot
-- cutoff, it creates the booking and an ACCEPTED order and writes the meal deduction in ONE transaction; each meal
-- runs in its own sub-transaction so one failure never blocks the batch. A balance below zero never blocks the meal.
-- Price is the live combo price at materialization time. A live sales-tax policy, a closed or sold-out slot, a
-- missing address for delivery and any other refusal leave no rows and are only counted.
-- Skips and pauses before the cutoff cancel an already-booked order and write ONE reversal of its deduction.
-- Grants: owner and subscriber functions to menuminute_app only; the materializer to menuminute_worker only;
-- internal helpers to nobody.
-- Rollback: DROP the functions named in the REVOKE statement at the end, then ALTER TABLE tiffin_bookings DROP COLUMN
-- customer_id, DROP COLUMN subscription_id, then DROP TABLE tiffin_subscription_meals, tiffin_subscription_skips,
-- tiffin_subscriptions. Ledger rows written by deductions and reversals stay (append-only by design).

ALTER TABLE tiffin_bookings ADD COLUMN customer_id text, ADD COLUMN subscription_id text;
ALTER TABLE tiffin_bookings ADD CONSTRAINT tiffin_bookings_customer_fkey FOREIGN KEY (organization_id,outlet_id,customer_id)
  REFERENCES tiffin_customers(organization_id,outlet_id,id);

CREATE TABLE tiffin_subscriptions (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  organization_id text NOT NULL REFERENCES organizations(id),
  outlet_id text NOT NULL,
  customer_id text NOT NULL,
  slot_kind text NOT NULL CONSTRAINT tiffin_sub_slot_check CHECK (slot_kind IN ('lunch','dinner')),
  weekdays smallint[] NOT NULL CONSTRAINT tiffin_sub_weekdays_check
    CHECK (cardinality(weekdays) BETWEEN 1 AND 7 AND weekdays <@ ARRAY[0,1,2,3,4,5,6]::smallint[]),
  combo_id text NOT NULL,
  addon_ids text[] NOT NULL DEFAULT '{}',
  quantity integer NOT NULL CONSTRAINT tiffin_sub_quantity_check CHECK (quantity >= 1),
  fulfillment_mode text NOT NULL CONSTRAINT tiffin_sub_mode_check CHECK (fulfillment_mode IN ('pickup','delivery')),
  start_date date NOT NULL,
  end_date date,
  paused boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active' CONSTRAINT tiffin_sub_status_check CHECK (status IN ('active','ended')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT tiffin_sub_dates_check CHECK (end_date IS NULL OR end_date >= start_date),
  CONSTRAINT tiffin_sub_org_outlet_id_key UNIQUE (organization_id,outlet_id,id),
  CONSTRAINT tiffin_sub_customer_fkey FOREIGN KEY (organization_id,outlet_id,customer_id)
    REFERENCES tiffin_customers(organization_id,outlet_id,id),
  CONSTRAINT tiffin_sub_combo_fkey FOREIGN KEY (organization_id,outlet_id,combo_id)
    REFERENCES tiffin_combos(organization_id,outlet_id,id)
);
CREATE INDEX tiffin_sub_active_idx ON tiffin_subscriptions(organization_id,outlet_id,status,paused);
ALTER TABLE tiffin_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON tiffin_subscriptions FROM PUBLIC,menuminute_app,menuminute_worker,menuminute_billing;

CREATE TABLE tiffin_subscription_skips (
  organization_id text NOT NULL REFERENCES organizations(id),
  outlet_id text NOT NULL,
  subscription_id text NOT NULL,
  local_date date NOT NULL,
  source text NOT NULL CONSTRAINT tiffin_skip_source_check CHECK (source IN ('owner','subscriber')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (subscription_id,local_date),
  CONSTRAINT tiffin_skip_sub_fkey FOREIGN KEY (organization_id,outlet_id,subscription_id)
    REFERENCES tiffin_subscriptions(organization_id,outlet_id,id)
);
ALTER TABLE tiffin_subscription_skips ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON tiffin_subscription_skips FROM PUBLIC,menuminute_app,menuminute_worker,menuminute_billing;

CREATE TABLE tiffin_subscription_meals (
  organization_id text NOT NULL REFERENCES organizations(id),
  outlet_id text NOT NULL,
  subscription_id text NOT NULL,
  local_date date NOT NULL,
  status text NOT NULL CONSTRAINT tiffin_meal_status_check CHECK (status IN ('booked','skipped')),
  booking_id text,
  order_id text,
  deduction_entry_id text,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (subscription_id,local_date),
  CONSTRAINT tiffin_meal_sub_fkey FOREIGN KEY (organization_id,outlet_id,subscription_id)
    REFERENCES tiffin_subscriptions(organization_id,outlet_id,id),
  CONSTRAINT tiffin_meal_booking_fkey FOREIGN KEY (organization_id,outlet_id,booking_id)
    REFERENCES tiffin_bookings(organization_id,outlet_id,id),
  CONSTRAINT tiffin_meal_entry_fkey FOREIGN KEY (organization_id,outlet_id,deduction_entry_id)
    REFERENCES tiffin_ledger_entries(organization_id,outlet_id,id)
);
ALTER TABLE tiffin_subscription_meals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON tiffin_subscription_meals FROM PUBLIC,menuminute_app,menuminute_worker,menuminute_billing;

-- ── Internal helpers (owner only) ──────────────────────────────────────────────────────────────────
CREATE FUNCTION app_private.tiffin_sub_cutoff(p_org text,p_outlet text,p_kind text,p_date date) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT ((p_date::timestamp+make_interval(mins=>s.start_minute)) AT TIME ZONE r.timezone)
   -make_interval(mins=>s.cutoff_minutes_before)
 FROM tiffin_slots s JOIN restaurants r ON r.id=s.outlet_id AND r.organization_id=s.organization_id
 WHERE s.organization_id=p_org AND s.outlet_id=p_outlet AND s.kind=p_kind
$$;

-- Anonymous callers have no member context, so the entitlement is read from the grant itself (0123 predicate).
CREATE FUNCTION app_private.tiffin_org_entitled(p_org text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app_private.is_community_edition() OR EXISTS(SELECT 1 FROM entitlement_grants g
  WHERE g.organization_id=p_org AND g.capability='ordering.new' AND g.revoked_at IS NULL
   AND g.starts_at<=statement_timestamp() AND g.ends_at>statement_timestamp())
$$;

-- Cancels a not-yet-prepared order exactly as transition_order would, without a staff permission check.
CREATE FUNCTION app_private.tiffin_cancel_order(p_org text,p_outlet text,p_order text,p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v orders%ROWTYPE;
BEGIN
 SELECT * INTO v FROM orders WHERE id=p_order AND restaurant_id=p_outlet FOR UPDATE;
 IF NOT FOUND OR v.status NOT IN ('pending','accepted') THEN
  RAISE EXCEPTION 'This meal has closed' USING ERRCODE='22023'; END IF;
 UPDATE orders SET status='cancelled',version=v.version+1,updated_at=clock_timestamp(),rejection_reason=p_reason
  WHERE id=v.id AND restaurant_id=p_outlet;
 INSERT INTO order_status_events(id,order_id,restaurant_id,from_status,to_status,status,note,actor_type)
 VALUES(gen_random_uuid()::text,v.id,p_outlet,v.status,'cancelled','cancelled',p_reason,'system');
 INSERT INTO outbox_events(id,organization_id,outlet_id,type,schema_version,aggregate_version,payload)
 VALUES(gen_random_uuid()::text,p_org,p_outlet,'order.status_changed',1,v.version+1,
  jsonb_build_object('orderId',v.id,'fromStatus',v.status,'toStatus','cancelled'));
END $$;

-- Cancels one booked meal before its cutoff and writes ONE reversal of its deduction. Returns true when released.
-- p_strict raises 'This meal has closed' when the cutoff has passed (a subscriber/owner skip); otherwise it returns false.
CREATE FUNCTION app_private.tiffin_sub_release_meal(p_sub text,p_date date,p_now timestamptz,p_strict boolean) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE sb tiffin_subscriptions%ROWTYPE; m tiffin_subscription_meals%ROWTYPE; v_cutoff timestamptz; d tiffin_ledger_entries%ROWTYPE;
BEGIN
 SELECT * INTO sb FROM tiffin_subscriptions WHERE id=p_sub;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('tiffin-sub:'||p_sub||':'||p_date::text,0));
 SELECT * INTO m FROM tiffin_subscription_meals WHERE subscription_id=p_sub AND local_date=p_date FOR UPDATE;
 IF NOT FOUND OR m.status<>'booked' THEN RETURN false; END IF;
 v_cutoff:=app_private.tiffin_sub_cutoff(sb.organization_id,sb.outlet_id,sb.slot_kind,p_date);
 IF v_cutoff IS NULL OR p_now>=v_cutoff THEN
  IF p_strict THEN RAISE EXCEPTION 'This meal has closed' USING ERRCODE='22023'; END IF;
  RETURN false;
 END IF;
 PERFORM app_private.tiffin_cancel_order(sb.organization_id,sb.outlet_id,m.order_id,'Subscription meal skipped');
 SELECT * INTO d FROM tiffin_ledger_entries WHERE organization_id=sb.organization_id AND outlet_id=sb.outlet_id AND id=m.deduction_entry_id;
 IF FOUND AND NOT EXISTS(SELECT 1 FROM tiffin_ledger_entries x WHERE x.reverses_entry_id=d.id) THEN
  INSERT INTO tiffin_ledger_entries(organization_id,outlet_id,customer_id,kind,amount_minor,currency,booking_id,
   reverses_entry_id,reason_code,idempotency_key)
  VALUES(d.organization_id,d.outlet_id,d.customer_id,'reversal',-d.amount_minor,d.currency,d.booking_id,d.id,'skip','rev:'||d.id);
 END IF;
 UPDATE tiffin_subscription_meals SET status='skipped',updated_at=clock_timestamp() WHERE subscription_id=p_sub AND local_date=p_date;
 RETURN true;
END $$;

CREATE FUNCTION app_private.tiffin_sub_release_future(p_sub text,p_now timestamptz) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE rec record; n integer:=0;
BEGIN
 FOR rec IN SELECT local_date FROM tiffin_subscription_meals WHERE subscription_id=p_sub AND status='booked' ORDER BY local_date LOOP
  IF app_private.tiffin_sub_release_meal(p_sub,rec.local_date,p_now,false) THEN n:=n+1; END IF;
 END LOOP;
 RETURN n;
END $$;

-- Skip or restore one date. Strict about the cutoff: a closed meal cannot be skipped or restored.
CREATE FUNCTION app_private.tiffin_sub_skip_core(p_org text,p_outlet text,p_sub text,p_date date,p_skip boolean,
 p_source text,p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE sb tiffin_subscriptions%ROWTYPE; v_cutoff timestamptz; v_tz text;
BEGIN
 SELECT * INTO sb FROM tiffin_subscriptions WHERE organization_id=p_org AND outlet_id=p_outlet AND id=p_sub;
 IF NOT FOUND OR p_date IS NULL OR p_skip IS NULL THEN RAISE EXCEPTION 'Subscription not allowed' USING ERRCODE='22023'; END IF;
 SELECT timezone INTO v_tz FROM restaurants WHERE id=p_outlet;
 IF p_date>(p_now AT TIME ZONE v_tz)::date+60 THEN RAISE EXCEPTION 'Invalid subscription' USING ERRCODE='22023'; END IF;
 v_cutoff:=app_private.tiffin_sub_cutoff(p_org,p_outlet,sb.slot_kind,p_date);
 IF v_cutoff IS NULL OR p_now>=v_cutoff THEN RAISE EXCEPTION 'This meal has closed' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('tiffin-sub:'||p_sub||':'||p_date::text,0));
 IF p_skip THEN
  INSERT INTO tiffin_subscription_skips(organization_id,outlet_id,subscription_id,local_date,source)
  VALUES(p_org,p_outlet,p_sub,p_date,p_source) ON CONFLICT DO NOTHING;
  PERFORM app_private.tiffin_sub_release_meal(p_sub,p_date,p_now,true);
 ELSE
  DELETE FROM tiffin_subscription_skips WHERE subscription_id=p_sub AND local_date=p_date;
 END IF;
 RETURN jsonb_build_object('subscriptionId',p_sub,'date',p_date::text,'skipped',p_skip);
END $$;

CREATE FUNCTION app_private.tiffin_sub_pause_core(p_org text,p_outlet text,p_sub text,p_paused boolean,p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE sb tiffin_subscriptions%ROWTYPE; v_released integer:=0;
BEGIN
 SELECT * INTO sb FROM tiffin_subscriptions WHERE organization_id=p_org AND outlet_id=p_outlet AND id=p_sub FOR UPDATE;
 IF NOT FOUND OR p_paused IS NULL OR sb.status<>'active' THEN RAISE EXCEPTION 'Subscription not allowed' USING ERRCODE='22023'; END IF;
 UPDATE tiffin_subscriptions SET paused=p_paused,updated_at=clock_timestamp() WHERE id=p_sub;
 IF p_paused THEN v_released:=app_private.tiffin_sub_release_future(p_sub,p_now); END IF;
 RETURN jsonb_build_object('subscriptionId',p_sub,'paused',p_paused,'released',v_released);
END $$;

-- ── Materializer ───────────────────────────────────────────────────────────────────────────────────
-- Returns an outcome word. Outcomes that must leave no rows RAISE (the batch wrapper's sub-transaction rolls back
-- the order counter increment too); purely "nothing to do" outcomes RETURN before any write.
CREATE FUNCTION app_private.tiffin_materialize_meal(p_sub text,p_date date,p_now timestamptz) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
 c_live constant text[]:=ARRAY['pending','accepted','preparing','ready','collected'];
 sb tiffin_subscriptions%ROWTYPE; c tiffin_customers%ROWTYPE; r restaurants%ROWTYPE; s tiffin_slots%ROWTYPE;
 cb tiffin_combos%ROWTYPE; m tiffin_subscription_meals%ROWTYPE; pol app_private.outlet_sales_tax_policies%ROWTYPE;
 v_cutoff timestamptz; v_start timestamptz; v_end timestamptz; v_offered text[]; v_found integer; v_addon_sum bigint;
 v_options jsonb; v_unit bigint; v_total bigint; v_used bigint; v_summary text; v_id text; v_tracking text;
 v_number integer; v_booking text; v_entry text; v_key text;
BEGIN
 SELECT * INTO sb FROM tiffin_subscriptions WHERE id=p_sub;
 IF NOT FOUND THEN RETURN 'missing'; END IF;
 PERFORM 1 FROM organizations WHERE id=sb.organization_id AND is_active FOR KEY SHARE;
 IF NOT FOUND THEN RETURN 'inactive'; END IF;
 SELECT * INTO r FROM restaurants WHERE id=sb.outlet_id AND organization_id=sb.organization_id AND is_active
  AND outlet_type='tiffin' FOR SHARE;
 IF NOT FOUND THEN RETURN 'inactive'; END IF;
 IF NOT app_private.tiffin_org_entitled(sb.organization_id) THEN RETURN 'not_entitled'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('tiffin-sub:'||p_sub||':'||p_date::text,0));
 SELECT * INTO sb FROM tiffin_subscriptions WHERE id=p_sub;
 IF sb.status<>'active' OR sb.paused OR p_date<sb.start_date OR (sb.end_date IS NOT NULL AND p_date>sb.end_date)
  OR NOT (EXTRACT(DOW FROM p_date)::smallint=ANY(sb.weekdays)) THEN RETURN 'not_due'; END IF;
 IF EXISTS(SELECT 1 FROM tiffin_subscription_skips WHERE subscription_id=p_sub AND local_date=p_date) THEN RETURN 'skipped'; END IF;
 SELECT * INTO m FROM tiffin_subscription_meals WHERE subscription_id=p_sub AND local_date=p_date FOR UPDATE;
 IF FOUND AND m.status='booked' THEN RETURN 'exists'; END IF;
 SELECT * INTO c FROM tiffin_customers WHERE organization_id=sb.organization_id AND outlet_id=sb.outlet_id AND id=sb.customer_id;
 IF NOT FOUND OR c.status<>'active' THEN RETURN 'inactive_customer'; END IF;
 SELECT * INTO s FROM tiffin_slots WHERE organization_id=r.organization_id AND outlet_id=r.id AND kind=sb.slot_kind AND enabled;
 IF NOT FOUND THEN RETURN 'no_slot'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('tiffin-slot:'||s.id||':'||p_date::text,0));
 v_start:=(p_date::timestamp+make_interval(mins=>s.start_minute)) AT TIME ZONE r.timezone;
 v_end:=(p_date::timestamp+make_interval(mins=>s.end_minute)) AT TIME ZONE r.timezone;
 v_cutoff:=v_start-make_interval(mins=>s.cutoff_minutes_before);
 IF p_now>=v_cutoff THEN RETURN 'closed'; END IF;
 v_offered:=ARRAY(SELECT jsonb_array_elements_text(
  app_private.tiffin_public_slot_day(r.organization_id,r.id,s.id,p_date)->'comboIds'));
 IF NOT (sb.combo_id=ANY(v_offered)) THEN RETURN 'not_offered'; END IF;
 SELECT * INTO cb FROM tiffin_combos WHERE organization_id=r.organization_id AND outlet_id=r.id AND id=sb.combo_id
  AND NOT archived AND currency=r.currency FOR SHARE;
 IF NOT FOUND THEN RETURN 'not_offered'; END IF;
 SELECT count(*),COALESCE(sum(a.price_minor),0),
  COALESCE(jsonb_agg(jsonb_build_object('groupId','addons','groupName','Add-ons','optionId',a.id,'optionName',a.label,
   'priceMinor',a.price_minor) ORDER BY array_position(sb.addon_ids,a.id)),'[]'::jsonb)
 INTO v_found,v_addon_sum,v_options
 FROM tiffin_combo_addons a WHERE a.organization_id=r.organization_id AND a.outlet_id=r.id AND a.combo_id=cb.id
  AND a.id=ANY(sb.addon_ids);
 IF v_found<>cardinality(sb.addon_ids) THEN RETURN 'not_offered'; END IF;
 v_unit:=cb.price_minor+v_addon_sum;
 IF v_unit>2147483647 OR v_unit*sb.quantity>2147483647 THEN RETURN 'too_large'; END IF;
 v_total:=v_unit*sb.quantity;
 IF s.capacity IS NOT NULL THEN
  SELECT COALESCE(sum(bk.meals),0) INTO v_used FROM tiffin_bookings bk
  JOIN orders o ON o.restaurant_id=bk.outlet_id AND o.id=bk.order_id
  WHERE bk.organization_id=r.organization_id AND bk.outlet_id=r.id AND bk.slot_id=s.id AND bk.local_date=p_date
   AND o.status=ANY(c_live);
  IF v_used+sb.quantity>s.capacity THEN RETURN 'sold_out'; END IF;
 END IF;
 IF sb.fulfillment_mode='delivery' THEN
  IF NOT ('delivery'=ANY(r.fulfillment_modes)) OR c.area_id IS NULL OR c.address IS NULL
   OR NOT EXISTS(SELECT 1 FROM tiffin_areas a WHERE a.organization_id=r.organization_id AND a.outlet_id=r.id AND a.id=c.area_id)
  THEN RETURN 'no_address'; END IF;
 ELSIF NOT (sb.fulfillment_mode=ANY(r.fulfillment_modes)) THEN RETURN 'no_address'; END IF;
 SELECT string_agg(i.label||' x'||i.quantity,', ' ORDER BY i.created_at,i.id) INTO v_summary
 FROM tiffin_combo_items i WHERE i.organization_id=r.organization_id AND i.outlet_id=r.id AND i.combo_id=cb.id;

 v_id:='ord-'||gen_random_uuid()::text; v_tracking:='trk-'||gen_random_uuid()::text;
 v_key:='sub:'||p_sub||':'||p_date::text||':'||gen_random_uuid()::text;
 v_number:=app_private.next_order_number(r.id,p_date);
 PERFORM pg_advisory_xact_lock(hashtextextended('outlet-sales-tax:'||r.id,0));
 SELECT * INTO pol FROM app_private.outlet_sales_tax_policies WHERE outlet_id=r.id AND organization_id=r.organization_id;
 IF FOUND AND pol.apply_to_orders AND pol.status='configured' THEN
  RAISE EXCEPTION 'tax_blocked' USING ERRCODE='22023'; END IF;
 PERFORM set_config('app.tiffin_booking','on:'||v_id,true);
 INSERT INTO orders(id,restaurant_id,table_id,customer_name,customer_phone,fulfillment_mode,requested_fulfillment_at,
  status,payment_status,currency,subtotal_minor,tax_minor,total_minor,subtotal_paise,tax_paise,total_paise,
  notes,client_submission_key,request_hash,tracking_token,expires_at,business_date,order_number,version)
 VALUES(v_id,r.id,NULL,c.name,c.phone,sb.fulfillment_mode,v_start,'accepted','unpaid',r.currency,v_total,0,v_total,
  v_total,0,v_total,NULL,v_key,encode(sha256(convert_to(v_key,'UTF8')),'hex'),v_tracking,v_end,p_date,v_number,1);
 PERFORM set_config('app.tiffin_booking','',true);
 INSERT INTO order_items(id,order_id,restaurant_id,menu_item_id,dish_id,variant_id,item_name,variant_name,
  selected_options,unit_price_minor,total_minor,unit_price_paise,total_paise,quantity,notes)
 VALUES(gen_random_uuid()::text,v_id,r.id,NULL,cb.id,NULL,cb.name,NULL,v_options,v_unit::integer,v_total::integer,
  v_unit::integer,v_total::integer,sb.quantity,NULLIF(v_summary,''));
 INSERT INTO order_status_events(id,order_id,restaurant_id,from_status,to_status,status,note,actor_type)
 VALUES(gen_random_uuid()::text,v_id,r.id,NULL,'accepted','accepted','Subscription meal booked','system');
 INSERT INTO outbox_events(id,organization_id,outlet_id,type,schema_version,aggregate_version,payload)
 VALUES(gen_random_uuid()::text,r.organization_id,r.id,'order.created',1,1,
  jsonb_build_object('orderId',v_id,'orderNumber',v_number,'totalMinor',v_total,'currency',r.currency));
 INSERT INTO tiffin_bookings(organization_id,outlet_id,order_id,slot_id,local_date,slot_kind,meals,cutoff_at,
  delivery_area_id,delivery_address,delivery_notes,customer_id,subscription_id)
 VALUES(r.organization_id,r.id,v_id,s.id,p_date,s.kind,sb.quantity,v_cutoff,
  CASE WHEN sb.fulfillment_mode='delivery' THEN c.area_id END,CASE WHEN sb.fulfillment_mode='delivery' THEN c.address END,
  CASE WHEN sb.fulfillment_mode='delivery' THEN c.notes END,c.id,sb.id) RETURNING id INTO v_booking;
 PERFORM app_private.commit_order_sales_tax(r.id,v_id,NULL,v_total,0);
 INSERT INTO tiffin_ledger_entries(organization_id,outlet_id,customer_id,kind,amount_minor,currency,booking_id,
  reason_code,idempotency_key)
 VALUES(r.organization_id,r.id,c.id,'meal_deduction',-v_total,r.currency,v_booking,'meal','meal:'||v_booking)
 RETURNING id INTO v_entry;
 INSERT INTO tiffin_subscription_meals(organization_id,outlet_id,subscription_id,local_date,status,booking_id,order_id,deduction_entry_id)
 VALUES(r.organization_id,r.id,p_sub,p_date,'booked',v_booking,v_id,v_entry)
 ON CONFLICT (subscription_id,local_date) DO UPDATE SET status='booked',booking_id=EXCLUDED.booking_id,
  order_id=EXCLUDED.order_id,deduction_entry_id=EXCLUDED.deduction_entry_id,updated_at=clock_timestamp();
 RETURN 'booked';
END $$;

-- Worker entry. Bounded: at most 2000 subscriptions and p_horizon (1..14) days per run; p_outlet limits a run to one outlet
-- (NULL = all, what the worker uses). Counts only, no personal data.
CREATE FUNCTION app_private.tiffin_materialize(p_now timestamptz,p_horizon integer,p_outlet text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE rec record; v_today date; d date; v_out text; v_counts jsonb:='{}'::jsonb;
BEGIN
 IF p_now IS NULL OR p_horizon IS NULL OR p_horizon NOT BETWEEN 1 AND 14 THEN
  RAISE EXCEPTION 'Invalid materialization' USING ERRCODE='22023'; END IF;
 FOR rec IN
  SELECT sb.id,r.timezone FROM tiffin_subscriptions sb JOIN restaurants r
    ON r.id=sb.outlet_id AND r.organization_id=sb.organization_id
  WHERE sb.status='active' AND NOT sb.paused AND r.is_active AND r.outlet_type='tiffin'
   AND (p_outlet IS NULL OR sb.outlet_id=p_outlet)
  ORDER BY sb.id LIMIT 2000
 LOOP
  v_today:=(p_now AT TIME ZONE rec.timezone)::date;
  FOR d IN SELECT g::date FROM generate_series(v_today,v_today+p_horizon-1,interval '1 day') g LOOP
   BEGIN
    v_out:=app_private.tiffin_materialize_meal(rec.id,d,p_now);
   EXCEPTION WHEN OTHERS THEN
    v_out:=CASE WHEN SQLERRM='tax_blocked' THEN 'tax_blocked' WHEN SQLSTATE IN ('40001','40P01','55P03') THEN 'retry' ELSE 'error' END;
   END;
   v_counts:=jsonb_set(v_counts,ARRAY[v_out],to_jsonb(COALESCE((v_counts->>v_out)::integer,0)+1));
  END LOOP;
 END LOOP;
 RETURN v_counts;
END $$;

-- ── Owner functions ────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION app_private.tiffin_subscription_save(p_outlet text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_org text; v_cur text; v_id text; v_cust text; v_kind text; v_days smallint[]; v_combo text; v_addons text[];
 v_qty bigint; v_mode text; v_start date; v_end date; sb tiffin_subscriptions%ROWTYPE; c tiffin_customers%ROWTYPE;
 v_found integer; v_before jsonb; v_after jsonb;
BEGIN
 IF NOT app_private.tiffin_can(p_outlet,'write') THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('tiffin:'||p_outlet,0));
 IF NOT app_private.tiffin_can(p_outlet,'write') THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE='42501'; END IF;
 SELECT organization_id,currency INTO v_org,v_cur FROM restaurants WHERE id=p_outlet;
 IF NOT app_private.tiffin_entitled(v_org) THEN RAISE EXCEPTION 'Subscriptions need the Ordering plan' USING ERRCODE='22023'; END IF;
 IF NOT app_private.tiffin_keys_ok(p,ARRAY['id','customerId','slotKind','weekdays','comboId','addonIds','quantity',
   'fulfillmentMode','startDate','endDate']) THEN RAISE EXCEPTION 'Invalid subscription' USING ERRCODE='22023'; END IF;
 v_cust:=app_private.tiffin_jid(p->'customerId'); v_combo:=app_private.tiffin_jid(p->'comboId');
 v_kind:=CASE WHEN jsonb_typeof(p->'slotKind')='string' AND p->>'slotKind' IN ('lunch','dinner') THEN p->>'slotKind' END;
 v_mode:=CASE WHEN jsonb_typeof(p->'fulfillmentMode')='string' AND p->>'fulfillmentMode' IN ('pickup','delivery') THEN p->>'fulfillmentMode' END;
 v_qty:=app_private.tiffin_jint(p->'quantity',1,2147483647);
 v_start:=app_private.tiffin_jdate(p->'startDate');
 IF jsonb_typeof(p->'endDate')='string' THEN v_end:=app_private.tiffin_jdate(p->'endDate'); IF v_end IS NULL THEN
   RAISE EXCEPTION 'Invalid subscription' USING ERRCODE='22023'; END IF;
 ELSIF COALESCE(jsonb_typeof(p->'endDate'),'null')<>'null' THEN RAISE EXCEPTION 'Invalid subscription' USING ERRCODE='22023'; END IF;
 IF jsonb_typeof(p->'weekdays')<>'array' OR jsonb_array_length(p->'weekdays') NOT BETWEEN 1 AND 7
  OR EXISTS(SELECT 1 FROM jsonb_array_elements(p->'weekdays') w WHERE app_private.tiffin_jint(w,0,6) IS NULL)
  OR jsonb_array_length(p->'weekdays')<>(SELECT count(DISTINCT w#>>'{}') FROM jsonb_array_elements(p->'weekdays') w)
 THEN RAISE EXCEPTION 'Invalid subscription' USING ERRCODE='22023'; END IF;
 v_days:=ARRAY(SELECT (w#>>'{}')::smallint FROM jsonb_array_elements(p->'weekdays') WITH ORDINALITY t(w,o) ORDER BY (w#>>'{}')::smallint);
 IF p ? 'addonIds' THEN
  v_addons:=app_private.tiffin_jids(p->'addonIds');
  IF v_addons IS NULL THEN RAISE EXCEPTION 'Invalid subscription' USING ERRCODE='22023'; END IF;
 ELSE v_addons:='{}'; END IF;
 IF v_cust IS NULL OR v_combo IS NULL OR v_kind IS NULL OR v_mode IS NULL OR v_qty IS NULL OR v_start IS NULL
  OR (v_end IS NOT NULL AND v_end<v_start) THEN RAISE EXCEPTION 'Invalid subscription' USING ERRCODE='22023'; END IF;
 SELECT * INTO c FROM tiffin_customers WHERE organization_id=v_org AND outlet_id=p_outlet AND id=v_cust AND status='active';
 IF NOT FOUND THEN RAISE EXCEPTION 'Customer not allowed' USING ERRCODE='22023'; END IF;
 IF v_mode='delivery' AND (c.area_id IS NULL OR c.address IS NULL) THEN
  RAISE EXCEPTION 'Invalid subscription' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM tiffin_combos WHERE organization_id=v_org AND outlet_id=p_outlet AND id=v_combo AND NOT archived AND currency=v_cur;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invalid subscription' USING ERRCODE='22023'; END IF;
 SELECT count(*) INTO v_found FROM tiffin_combo_addons a WHERE a.organization_id=v_org AND a.outlet_id=p_outlet
  AND a.combo_id=v_combo AND a.id=ANY(v_addons);
 IF v_found<>cardinality(v_addons) THEN RAISE EXCEPTION 'Invalid subscription' USING ERRCODE='22023'; END IF;
 IF p ? 'id' THEN
  v_id:=app_private.tiffin_jid(p->'id');
  IF v_id IS NULL THEN RAISE EXCEPTION 'Invalid subscription' USING ERRCODE='22023'; END IF;
  SELECT * INTO sb FROM tiffin_subscriptions WHERE organization_id=v_org AND outlet_id=p_outlet AND id=v_id AND status='active' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Subscription not allowed' USING ERRCODE='22023'; END IF;
  v_before:=jsonb_build_object('id',sb.id,'comboId',sb.combo_id,'weekdays',sb.weekdays,'quantity',sb.quantity);
  UPDATE tiffin_subscriptions SET customer_id=v_cust,slot_kind=v_kind,weekdays=v_days,combo_id=v_combo,addon_ids=v_addons,
   quantity=v_qty::integer,fulfillment_mode=v_mode,start_date=v_start,end_date=v_end,updated_at=clock_timestamp()
   WHERE id=v_id RETURNING * INTO sb;
  -- Future meals booked under the old pattern are released (before their cutoff) and rebooked by the materializer.
  PERFORM app_private.tiffin_sub_release_future(v_id,clock_timestamp());
 ELSE
  IF (SELECT count(*) FROM tiffin_subscriptions x WHERE x.organization_id=v_org AND x.outlet_id=p_outlet AND x.status='active')>=500
   THEN RAISE EXCEPTION 'Subscription limit reached' USING ERRCODE='22023'; END IF;
  INSERT INTO tiffin_subscriptions(organization_id,outlet_id,customer_id,slot_kind,weekdays,combo_id,addon_ids,quantity,
   fulfillment_mode,start_date,end_date)
  VALUES(v_org,p_outlet,v_cust,v_kind,v_days,v_combo,v_addons,v_qty::integer,v_mode,v_start,v_end) RETURNING * INTO sb;
 END IF;
 v_after:=jsonb_build_object('id',sb.id,'comboId',sb.combo_id,'weekdays',sb.weekdays,'quantity',sb.quantity);
 PERFORM app_private.tiffin_audit(p_outlet,'tiffin.subscription.save','tiffin_subscription',sb.id,v_before,v_after);
 RETURN jsonb_build_object('id',sb.id,'customerId',sb.customer_id,'slotKind',sb.slot_kind,'weekdays',to_jsonb(sb.weekdays),
  'comboId',sb.combo_id,'addonIds',to_jsonb(sb.addon_ids),'quantity',sb.quantity,'fulfillmentMode',sb.fulfillment_mode,
  'startDate',sb.start_date::text,'endDate',sb.end_date::text,'paused',sb.paused,'status',sb.status);
END $$;

-- {id, action: pause|resume|end}
CREATE FUNCTION app_private.tiffin_subscription_set(p_outlet text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_org text; v_id text; v_action text; v_res jsonb;
BEGIN
 IF NOT app_private.tiffin_can(p_outlet,'write') THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('tiffin:'||p_outlet,0));
 IF NOT app_private.tiffin_can(p_outlet,'write') THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE='42501'; END IF;
 SELECT organization_id INTO v_org FROM restaurants WHERE id=p_outlet;
 IF NOT app_private.tiffin_keys_ok(p,ARRAY['id','action']) THEN RAISE EXCEPTION 'Invalid subscription' USING ERRCODE='22023'; END IF;
 v_id:=app_private.tiffin_jid(p->'id');
 v_action:=CASE WHEN jsonb_typeof(p->'action')='string' AND p->>'action' IN ('pause','resume','end') THEN p->>'action' END;
 IF v_id IS NULL OR v_action IS NULL THEN RAISE EXCEPTION 'Invalid subscription' USING ERRCODE='22023'; END IF;
 IF v_action IN ('pause','resume') THEN
  IF v_action='resume' AND NOT app_private.tiffin_entitled(v_org) THEN
   RAISE EXCEPTION 'Subscriptions need the Ordering plan' USING ERRCODE='22023'; END IF;
  v_res:=app_private.tiffin_sub_pause_core(v_org,p_outlet,v_id,v_action='pause',clock_timestamp());
 ELSE
  PERFORM 1 FROM tiffin_subscriptions WHERE organization_id=v_org AND outlet_id=p_outlet AND id=v_id AND status='active' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Subscription not allowed' USING ERRCODE='22023'; END IF;
  UPDATE tiffin_subscriptions SET status='ended',updated_at=clock_timestamp() WHERE id=v_id;
  v_res:=jsonb_build_object('subscriptionId',v_id,'ended',true,'released',app_private.tiffin_sub_release_future(v_id,clock_timestamp()));
 END IF;
 PERFORM app_private.tiffin_audit(p_outlet,'tiffin.subscription.'||v_action,'tiffin_subscription',v_id,NULL,v_res);
 RETURN v_res;
END $$;

-- {id, date, skip}
CREATE FUNCTION app_private.tiffin_subscription_skip(p_outlet text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_org text; v_id text; v_date date; v_res jsonb;
BEGIN
 IF NOT app_private.tiffin_can(p_outlet,'write') THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('tiffin:'||p_outlet,0));
 IF NOT app_private.tiffin_can(p_outlet,'write') THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE='42501'; END IF;
 SELECT organization_id INTO v_org FROM restaurants WHERE id=p_outlet;
 IF NOT app_private.tiffin_keys_ok(p,ARRAY['id','date','skip']) OR jsonb_typeof(p->'skip') IS DISTINCT FROM 'boolean'
  THEN RAISE EXCEPTION 'Invalid subscription' USING ERRCODE='22023'; END IF;
 v_id:=app_private.tiffin_jid(p->'id'); v_date:=app_private.tiffin_jdate(p->'date');
 IF v_id IS NULL OR v_date IS NULL THEN RAISE EXCEPTION 'Invalid subscription' USING ERRCODE='22023'; END IF;
 v_res:=app_private.tiffin_sub_skip_core(v_org,p_outlet,v_id,v_date,(p->>'skip')::boolean,'owner',clock_timestamp());
 PERFORM app_private.tiffin_audit(p_outlet,'tiffin.subscription.skip','tiffin_subscription',v_id,NULL,v_res);
 RETURN v_res;
END $$;

CREATE FUNCTION app_private.tiffin_subscription_list(p_outlet text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_org text;
BEGIN
 IF NOT app_private.tiffin_can(p_outlet,'write') THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE='42501'; END IF;
 SELECT organization_id INTO v_org FROM restaurants WHERE id=p_outlet;
 RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',sb.id,'customerId',sb.customer_id,'customerName',c.name,
   'slotKind',sb.slot_kind,'weekdays',to_jsonb(sb.weekdays),'comboId',sb.combo_id,'comboName',cb.name,
   'addonIds',to_jsonb(sb.addon_ids),'quantity',sb.quantity,'fulfillmentMode',sb.fulfillment_mode,
   'startDate',sb.start_date::text,'endDate',sb.end_date::text,'paused',sb.paused,'status',sb.status,
   'skippedDates',COALESCE((SELECT jsonb_agg(k.local_date::text ORDER BY k.local_date) FROM tiffin_subscription_skips k
     WHERE k.subscription_id=sb.id AND k.local_date>=current_date-1),'[]'::jsonb))
   ORDER BY (sb.status='active') DESC,lower(c.name),sb.id)
  FROM tiffin_subscriptions sb JOIN tiffin_customers c ON c.organization_id=sb.organization_id AND c.outlet_id=sb.outlet_id AND c.id=sb.customer_id
  JOIN tiffin_combos cb ON cb.organization_id=sb.organization_id AND cb.outlet_id=sb.outlet_id AND cb.id=sb.combo_id
  WHERE sb.organization_id=v_org AND sb.outlet_id=p_outlet),'[]'::jsonb);
END $$;

-- ── Subscriber (private link) functions: anonymous, token-scoped, identical NULL for every non-match ──
CREATE FUNCTION app_private.tiffin_subscriber_ctx(p_token text,OUT c tiffin_customers,OUT r restaurants) RETURNS record
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF p_token IS NULL OR p_token !~ '^[0-9a-f]{64}$' THEN RETURN; END IF;
 SELECT * INTO c FROM tiffin_customers WHERE link_token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex') AND status='active';
 IF NOT FOUND THEN c:=NULL; RETURN; END IF;
 SELECT x.* INTO r FROM restaurants x JOIN organizations o ON o.id=x.organization_id
  WHERE x.id=c.outlet_id AND x.organization_id=c.organization_id AND x.is_active AND o.is_active AND x.outlet_type='tiffin';
 IF NOT FOUND OR NOT app_private.tiffin_org_entitled(c.organization_id) THEN c:=NULL; r:=NULL; END IF;
END $$;

CREATE FUNCTION app_private.tiffin_subscriber_read(p_token text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE x record; v_today date; v_bal bigint;
BEGIN
 SELECT * INTO x FROM app_private.tiffin_subscriber_ctx(p_token);
 IF x.c IS NULL OR (x.c).id IS NULL THEN RETURN NULL; END IF;
 v_today:=(clock_timestamp() AT TIME ZONE (x.r).timezone)::date;
 SELECT COALESCE(sum(amount_minor),0) INTO v_bal FROM tiffin_ledger_entries
  WHERE organization_id=(x.c).organization_id AND outlet_id=(x.c).outlet_id AND customer_id=(x.c).id;
 RETURN jsonb_build_object('outletName',(x.r).name,'currency',(x.r).currency,
  'firstName',split_part((x.c).name,' ',1),'balanceMinor',v_bal::text,'owed',v_bal<0,
  'subscriptions',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',sb.id,'slotKind',sb.slot_kind,
     'weekdays',to_jsonb(sb.weekdays),'comboName',cb.name,'quantity',sb.quantity,'paused',sb.paused,
     'startDate',sb.start_date::text,'endDate',sb.end_date::text) ORDER BY sb.created_at,sb.id)
    FROM tiffin_subscriptions sb JOIN tiffin_combos cb ON cb.organization_id=sb.organization_id
     AND cb.outlet_id=sb.outlet_id AND cb.id=sb.combo_id
    WHERE sb.organization_id=(x.c).organization_id AND sb.outlet_id=(x.c).outlet_id AND sb.customer_id=(x.c).id
     AND sb.status='active'),'[]'::jsonb),
  'upcoming',COALESCE((SELECT jsonb_agg(u ORDER BY u->>'date',u->>'slotKind') FROM (
    SELECT jsonb_build_object('subscriptionId',sb.id,'date',d::date::text,'slotKind',sb.slot_kind,'comboName',cb.name,
     'quantity',sb.quantity,
     'state',CASE WHEN sk.local_date IS NOT NULL THEN 'skipped' WHEN sb.paused THEN 'paused'
       WHEN m.status='booked' THEN 'booked' ELSE 'planned' END,
     'canChange',COALESCE(clock_timestamp()<app_private.tiffin_sub_cutoff(sb.organization_id,sb.outlet_id,sb.slot_kind,d::date),false)) u
    FROM tiffin_subscriptions sb JOIN tiffin_combos cb ON cb.organization_id=sb.organization_id
     AND cb.outlet_id=sb.outlet_id AND cb.id=sb.combo_id
    CROSS JOIN LATERAL generate_series(v_today,v_today+13,interval '1 day') d
    LEFT JOIN tiffin_subscription_skips sk ON sk.subscription_id=sb.id AND sk.local_date=d::date
    LEFT JOIN tiffin_subscription_meals m ON m.subscription_id=sb.id AND m.local_date=d::date
    WHERE sb.organization_id=(x.c).organization_id AND sb.outlet_id=(x.c).outlet_id AND sb.customer_id=(x.c).id
     AND sb.status='active' AND d::date>=sb.start_date AND (sb.end_date IS NULL OR d::date<=sb.end_date)
     AND EXTRACT(DOW FROM d)::smallint=ANY(sb.weekdays) LIMIT 60) q),'[]'::jsonb));
END $$;

CREATE FUNCTION app_private.tiffin_subscriber_skip(p_token text,p_sub text,p_date date,p_skip boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE x record;
BEGIN
 SELECT * INTO x FROM app_private.tiffin_subscriber_ctx(p_token);
 IF x.c IS NULL OR (x.c).id IS NULL THEN RETURN NULL; END IF;
 IF p_sub IS NULL OR NOT EXISTS(SELECT 1 FROM tiffin_subscriptions sb WHERE sb.id=p_sub
   AND sb.organization_id=(x.c).organization_id AND sb.outlet_id=(x.c).outlet_id AND sb.customer_id=(x.c).id
   AND sb.status='active') THEN RETURN NULL; END IF;
 RETURN app_private.tiffin_sub_skip_core((x.c).organization_id,(x.c).outlet_id,p_sub,p_date,p_skip,'subscriber',clock_timestamp());
END $$;

CREATE FUNCTION app_private.tiffin_subscriber_pause(p_token text,p_sub text,p_paused boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE x record;
BEGIN
 SELECT * INTO x FROM app_private.tiffin_subscriber_ctx(p_token);
 IF x.c IS NULL OR (x.c).id IS NULL THEN RETURN NULL; END IF;
 IF p_sub IS NULL OR NOT EXISTS(SELECT 1 FROM tiffin_subscriptions sb WHERE sb.id=p_sub
   AND sb.organization_id=(x.c).organization_id AND sb.outlet_id=(x.c).outlet_id AND sb.customer_id=(x.c).id
   AND sb.status='active') THEN RETURN NULL; END IF;
 RETURN app_private.tiffin_sub_pause_core((x.c).organization_id,(x.c).outlet_id,p_sub,p_paused,clock_timestamp());
END $$;

REVOKE ALL ON FUNCTION app_private.tiffin_sub_cutoff(text,text,text,date),app_private.tiffin_org_entitled(text),
 app_private.tiffin_cancel_order(text,text,text,text),app_private.tiffin_sub_release_meal(text,date,timestamptz,boolean),
 app_private.tiffin_sub_release_future(text,timestamptz),
 app_private.tiffin_sub_skip_core(text,text,text,date,boolean,text,timestamptz),
 app_private.tiffin_sub_pause_core(text,text,text,boolean,timestamptz),
 app_private.tiffin_materialize_meal(text,date,timestamptz),app_private.tiffin_materialize(timestamptz,integer,text),
 app_private.tiffin_subscription_save(text,jsonb),app_private.tiffin_subscription_set(text,jsonb),
 app_private.tiffin_subscription_skip(text,jsonb),app_private.tiffin_subscription_list(text),
 app_private.tiffin_subscriber_ctx(text),app_private.tiffin_subscriber_read(text),
 app_private.tiffin_subscriber_skip(text,text,date,boolean),app_private.tiffin_subscriber_pause(text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.tiffin_subscription_save(text,jsonb),app_private.tiffin_subscription_set(text,jsonb),
 app_private.tiffin_subscription_skip(text,jsonb),app_private.tiffin_subscription_list(text),
 app_private.tiffin_subscriber_read(text),app_private.tiffin_subscriber_skip(text,text,date,boolean),
 app_private.tiffin_subscriber_pause(text,text,boolean) TO menuminute_app;
GRANT EXECUTE ON FUNCTION app_private.tiffin_materialize(timestamptz,integer,text) TO menuminute_worker;
