-- 0119: Tiffin & Home-Chef Hub phase 3 day bookings (ADR 032). A guest books combo meals for one
-- outlet-local date and one slot (pickup or owner delivery); the booking is an ordinary order created in
-- the same transaction as its order_items, status event, order.created outbox event, zero-tax snapshot
-- and the private tiffin_bookings row (all or nothing). app_private.submit_guest_order, the POS paths and
-- every earlier function are NOT redefined.
-- Objects:
-- 1. tiffin_areas gains UNIQUE (organization_id,outlet_id,id) so bookings can reference an area with the
--    phase 1 3-column composite FK (no data change).
-- 2. Table tiffin_bookings: composite FKs to restaurants, orders (restaurant_id,id), tiffin_slots and
--    tiffin_areas (area ON DELETE SET NULL (delivery_area_id)); UNIQUE (organization_id,outlet_id,
--    order_id); RLS enabled; all direct access revoked from PUBLIC, menuminute_app, menuminute_worker
--    and menuminute_billing. Delivery address and notes live only here (private customer data), never
--    on orders and never in the public tracking payload.
-- 3. Trigger orders_delivery_tiffin_booking_only (BEFORE INSERT OR UPDATE OF fulfillment_mode ON orders):
--    a 'delivery' order is refused (42501 'Delivery orders can only be created by tiffin booking')
--    unless the outlet is outlet_type='tiffin' AND the transaction-local marker app.tiffin_booking equals
--    'on:'||NEW.id. Only tiffin_book_at sets the marker, immediately before its orders INSERT, for the
--    order id it generated, and clears it right after. Binding the marker to the order id means a caller
--    that sets the (user-settable) GUC itself still cannot make submit_guest_order or the POS create a
--    delivery order: those functions generate a random order id the caller cannot predict.
--    menuminute_app has no INSERT/UPDATE on orders, so there is no other write path.
-- 4. app_private.tiffin_book(token,payload) (menuminute_app only) and the owner-only clock-injected
--    app_private.tiffin_book_at(token,payload,now) used by tests for DST boundaries.
-- Contract of tiffin_book_at (every failure creates nothing):
-- * Input: every payload key validated in SQL (unknown keys, wrong types, unbounded strings rejected
--   with 22023 'Invalid booking'); ids match ^[A-Za-z0-9_-]{1,128}$; phone E.164; quantities are
--   positive whole numbers up to the integer column limit, at most 100 lines, at most 20 distinct add-ons
--   per line; money is checked bigint arithmetic, total <= 2147483647 else 22023 'Order total too large'.
-- * Token resolution is app_private.free_menu_public's (active qr, active+published outlet, active
--   organization) plus outlet_type='tiffin'; any non-match is 22023 'Menu unavailable' (no existence
--   oracle). No organization id is ever returned.
-- * Idempotency: the guest-order key namespace (advisory lock outlet||':'||key, unique index
--   orders_submission_key_idx); same key + same requestHash returns the stored booking with
--   isDuplicate=true; a different hash is 22023 'Submission key reused with different cart'.
-- * Entitlement and Free intake exactly as guest orders (0079): app_private.paid_ordering_active, else the
--   'free-intake:'||outlet lock and app_private.free_intake_state ('full' => 42501 'Free monthly order
--   limit reached', otherwise 42501 'Online ordering is not enabled for this outlet'). Bookings carry a
--   tracking token, so orders_trusted_intake_source classifies them 'guest_menu' and they count toward
--   the free allowance like guest orders.
-- * Sales tax: just before the orders INSERT, under the 0107 'outlet-sales-tax:'||outlet lock, a policy with apply_to_orders AND
--   status='configured' refuses with 22023 'Online booking is unavailable while sales tax is enabled for
--   this outlet' (fail closed). Otherwise the zero-tax snapshot is committed through
--   app_private.commit_order_sales_tax exactly as guest orders do.
-- * Offer: app_private.tiffin_public_slot_day (0117) decides what is offered (override replaces the
--   weekday menu, closed offers nothing, archived combos never); the slot must be enabled; dates are
--   outlet-local (restaurants.timezone) within today..today+366.
-- * Cutoff instant = ((date + start_minute) local) AT TIME ZONE tz - cutoff_minutes_before, a real
--   instant (DST-correct); now >= cutoff => 22023 'Booking for this meal has closed'. Snapshotted on the
--   booking. requested_fulfillment_at = slot start instant, expires_at = slot end instant,
--   business_date = the slot's local date, order number from app_private.next_order_number(outlet,date).
-- * Capacity: under pg_advisory_xact_lock(hashtextextended('tiffin-slot:'||slot||':'||date,0)), the sum
--   of booked meals (combo quantities; add-ons do not count) whose order status is pending, accepted,
--   preparing, ready or collected, plus this booking, must not exceed tiffin_slots.capacity (NULL =
--   unlimited) else 22023 'This meal is sold out'. Rejected/cancelled/expired orders release capacity.
-- * Prices are re-read from the live combos (row locks FOR SHARE, ascending id) and compared with
--   quotedTotalMinor: mismatch => 40001 'The menu changed; please review your booking'.
-- Lock order (consistent with manage_organization and tiffin_combo_save, never the reverse):
--   organizations FOR KEY SHARE -> restaurants FOR SHARE -> advisory outlet:key (idempotency) ->
--   advisory free-intake:outlet (Free outlets only) -> advisory tiffin-slot:slot:date ->
--   tiffin_slots FOR SHARE -> tiffin_combos FOR SHARE (ascending id) -> app_private.order_counters row
--   (next_order_number) -> advisory outlet-sales-tax:outlet -> orders/order_items/outbox/tiffin_bookings
--   inserts (commit_order_sales_tax re-takes the held sales-tax lock and the new order row only).
--   The counter row is taken BEFORE the sales-tax lock, exactly as submit_guest_order and the POS do
--   (next_order_number, then commit_order_sales_tax), so a same-day booking cannot deadlock with them;
--   the outlet-wide sales-tax lock is held only from just before the orders INSERT until commit.
-- Clock: the cutoff and the booking window use the clock as of after the slot-day lock wait
--   (p_now + time spent waiting), and the cutoff is checked again right before the orders INSERT, so a
--   booking that queued before the cutoff cannot commit after it. Clock injection (p_now) still works.
-- lock_timeout: the FK to orders and the trigger on orders take SHARE ROW EXCLUSIVE on the hot orders
--   table; SET LOCAL lock_timeout='3s' (transaction-scoped, the runner applies one transaction per file)
--   makes the migration fail cleanly and retryably instead of queueing every order write behind it.
-- Rollback: DROP TRIGGER orders_delivery_tiffin_booking_only ON orders; DROP FUNCTION
-- app_private.tiffin_book(text,jsonb), app_private.tiffin_book_at(text,jsonb,timestamptz),
-- app_private.orders_delivery_tiffin_booking_only(); DROP TABLE tiffin_bookings; ALTER TABLE tiffin_areas
-- DROP CONSTRAINT tiffin_areas_org_outlet_id_key. Booking orders stay ordinary orders; no data needs
-- restoring (dropping tiffin_bookings discards only the slot link and delivery address).

SET LOCAL lock_timeout = '3s';

ALTER TABLE tiffin_areas ADD CONSTRAINT tiffin_areas_org_outlet_id_key UNIQUE (organization_id,outlet_id,id);

CREATE TABLE tiffin_bookings (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  organization_id text NOT NULL REFERENCES organizations(id),
  outlet_id text NOT NULL,
  order_id text NOT NULL,
  slot_id text NOT NULL,
  local_date date NOT NULL,
  slot_kind text NOT NULL CONSTRAINT tiffin_bookings_slot_kind_check CHECK (slot_kind IN ('lunch','dinner')),
  meals bigint NOT NULL CONSTRAINT tiffin_bookings_meals_check CHECK (meals >= 1),
  cutoff_at timestamptz NOT NULL,
  delivery_area_id text,
  delivery_address text CONSTRAINT tiffin_bookings_address_check
    CHECK (delivery_address IS NULL OR length(delivery_address) BETWEEN 1 AND 300),
  delivery_notes text CONSTRAINT tiffin_bookings_notes_check
    CHECK (delivery_notes IS NULL OR length(delivery_notes) BETWEEN 1 AND 300),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT tiffin_bookings_order_key UNIQUE (order_id),
  CONSTRAINT tiffin_bookings_org_outlet_order_key UNIQUE (organization_id,outlet_id,order_id),
  CONSTRAINT tiffin_bookings_org_outlet_id_key UNIQUE (organization_id,outlet_id,id),
  CONSTRAINT tiffin_bookings_outlet_fkey FOREIGN KEY (organization_id,outlet_id)
    REFERENCES restaurants(organization_id,id),
  CONSTRAINT tiffin_bookings_order_fkey FOREIGN KEY (outlet_id,order_id)
    REFERENCES orders(restaurant_id,id),
  CONSTRAINT tiffin_bookings_slot_fkey FOREIGN KEY (organization_id,outlet_id,slot_id)
    REFERENCES tiffin_slots(organization_id,outlet_id,id),
  CONSTRAINT tiffin_bookings_area_fkey FOREIGN KEY (organization_id,outlet_id,delivery_area_id)
    REFERENCES tiffin_areas(organization_id,outlet_id,id) ON DELETE SET NULL (delivery_area_id)
);
CREATE INDEX tiffin_bookings_slot_day_idx ON tiffin_bookings(organization_id,outlet_id,slot_id,local_date);
CREATE INDEX tiffin_bookings_area_idx ON tiffin_bookings(organization_id,outlet_id,delivery_area_id);
ALTER TABLE tiffin_bookings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON tiffin_bookings FROM PUBLIC,menuminute_app,menuminute_worker,menuminute_billing;

-- ── Delivery orders only through tiffin booking ─────────────────────────────────────────────────────
CREATE FUNCTION app_private.orders_delivery_tiffin_booking_only() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.fulfillment_mode='delivery'
  AND (TG_OP='INSERT' OR OLD.fulfillment_mode IS DISTINCT FROM NEW.fulfillment_mode)
  AND NOT (COALESCE(current_setting('app.tiffin_booking',true),'')='on:'||NEW.id
   AND EXISTS(SELECT 1 FROM restaurants r WHERE r.id=NEW.restaurant_id AND r.outlet_type='tiffin')) THEN
  RAISE EXCEPTION 'Delivery orders can only be created by tiffin booking' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_private.orders_delivery_tiffin_booking_only() FROM PUBLIC;
CREATE TRIGGER orders_delivery_tiffin_booking_only BEFORE INSERT OR UPDATE OF fulfillment_mode ON orders
FOR EACH ROW EXECUTE FUNCTION app_private.orders_delivery_tiffin_booking_only();

-- ── Booking ────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION app_private.tiffin_book_at(p_token text,p_payload jsonb,p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
 c_id_re constant text:='^[A-Za-z0-9_-]{1,128}$';
 c_live constant text[]:=ARRAY['pending','accepted','preparing','ready','collected'];
 r restaurants%ROWTYPE; v_org text; v_outlet text; prior orders%ROWTYPE; b tiffin_bookings%ROWTYPE;
 s tiffin_slots%ROWTYPE; cb tiffin_combos%ROWTYPE; pol app_private.outlet_sales_tax_policies%ROWTYPE;
 v_key text; v_hash text; v_date date; v_kind text; v_mode text; v_quoted bigint; v_name text; v_phone text;
 v_area text; v_address text; v_dnotes text; v_notes text; v_intake text; v_today date;
 v_start timestamptz; v_end timestamptz; v_cutoff timestamptz; v_offered text[]; v_combo_ids text[];
 v_line jsonb; v_addons text[]; v_qty bigint; v_unit bigint; v_line_total bigint; v_sum bigint:=0;
 v_meals bigint:=0; v_used bigint; v_options jsonb; v_addon_sum bigint; v_found integer; v_summary text;
 v_id text; v_tracking text; v_number integer; v_booking text; v_lines jsonb:='[]'::jsonb; v_cid text;
 v_entry timestamptz:=clock_timestamp(); v_now timestamptz;
BEGIN
 -- ── 1. Input (no table access) ──
 IF p_now IS NULL OR p_token IS NULL OR length(p_token) NOT BETWEEN 1 AND 128 THEN
  RAISE EXCEPTION 'Menu unavailable' USING ERRCODE='22023'; END IF;
 IF NOT app_private.tiffin_keys_ok(p_payload,ARRAY['clientSubmissionKey','requestHash','localDate','slotKind',
   'fulfillmentMode','lines','quotedTotalMinor','customerName','customerPhone','deliveryAreaId',
   'deliveryAddress','deliveryNotes','notes'])
 THEN RAISE EXCEPTION 'Invalid booking' USING ERRCODE='22023'; END IF;
 IF jsonb_typeof(p_payload->'clientSubmissionKey') IS DISTINCT FROM 'string'
  OR p_payload->>'clientSubmissionKey' !~ c_id_re
  OR jsonb_typeof(p_payload->'requestHash') IS DISTINCT FROM 'string'
  OR p_payload->>'requestHash' !~ '^[0-9a-f]{64}$'
  OR jsonb_typeof(p_payload->'slotKind') IS DISTINCT FROM 'string'
  OR p_payload->>'slotKind' NOT IN ('lunch','dinner')
  OR jsonb_typeof(p_payload->'fulfillmentMode') IS DISTINCT FROM 'string'
  OR p_payload->>'fulfillmentMode' NOT IN ('pickup','delivery')
  OR jsonb_typeof(p_payload->'customerPhone') IS DISTINCT FROM 'string'
  OR p_payload->>'customerPhone' !~ '^\+[1-9][0-9]{7,14}$'
 THEN RAISE EXCEPTION 'Invalid booking' USING ERRCODE='22023'; END IF;
 v_key:=p_payload->>'clientSubmissionKey'; v_hash:=p_payload->>'requestHash';
 v_kind:=p_payload->>'slotKind'; v_mode:=p_payload->>'fulfillmentMode'; v_phone:=p_payload->>'customerPhone';
 v_date:=app_private.tiffin_jdate(p_payload->'localDate');
 v_name:=app_private.tiffin_jlabel(p_payload->'customerName',80);
 IF v_date IS NULL OR v_name IS NULL THEN RAISE EXCEPTION 'Invalid booking' USING ERRCODE='22023'; END IF;
 IF jsonb_typeof(p_payload->'quotedTotalMinor')='number' THEN
  v_quoted:=app_private.tiffin_jint(p_payload->'quotedTotalMinor',0,9223372036854775807);
 ELSIF jsonb_typeof(p_payload->'quotedTotalMinor')='string'
  AND p_payload->>'quotedTotalMinor' ~ '^(0|[1-9][0-9]{0,18})$'
  AND (p_payload->>'quotedTotalMinor')::numeric<=9223372036854775807 THEN
  v_quoted:=(p_payload->>'quotedTotalMinor')::bigint;
 END IF;
 IF v_quoted IS NULL THEN RAISE EXCEPTION 'Invalid booking' USING ERRCODE='22023'; END IF;
 -- Optional strings: absent or JSON null mean "none"; otherwise a bounded string.
 IF jsonb_typeof(p_payload->'notes')='string' THEN
  IF length(p_payload->>'notes')>500 THEN RAISE EXCEPTION 'Invalid booking' USING ERRCODE='22023'; END IF;
  v_notes:=NULLIF(btrim(p_payload->>'notes'),'');
 ELSIF COALESCE(jsonb_typeof(p_payload->'notes'),'null')<>'null' THEN
  RAISE EXCEPTION 'Invalid booking' USING ERRCODE='22023'; END IF;
 IF jsonb_typeof(p_payload->'deliveryAreaId')='string' AND p_payload->>'deliveryAreaId' ~ c_id_re THEN
  v_area:=p_payload->>'deliveryAreaId';
 ELSIF COALESCE(jsonb_typeof(p_payload->'deliveryAreaId'),'null')<>'null' THEN
  RAISE EXCEPTION 'Invalid booking' USING ERRCODE='22023'; END IF;
 IF jsonb_typeof(p_payload->'deliveryAddress')='string' THEN
  v_address:=app_private.tiffin_jlabel(p_payload->'deliveryAddress',300);
  IF v_address IS NULL AND length(p_payload->>'deliveryAddress')>300 THEN
   RAISE EXCEPTION 'Invalid booking' USING ERRCODE='22023'; END IF;
 ELSIF COALESCE(jsonb_typeof(p_payload->'deliveryAddress'),'null')<>'null' THEN
  RAISE EXCEPTION 'Invalid booking' USING ERRCODE='22023'; END IF;
 IF jsonb_typeof(p_payload->'deliveryNotes')='string' THEN
  IF length(p_payload->>'deliveryNotes')>300 THEN RAISE EXCEPTION 'Invalid booking' USING ERRCODE='22023'; END IF;
  v_dnotes:=NULLIF(btrim(p_payload->>'deliveryNotes'),'');
 ELSIF COALESCE(jsonb_typeof(p_payload->'deliveryNotes'),'null')<>'null' THEN
  RAISE EXCEPTION 'Invalid booking' USING ERRCODE='22023'; END IF;
 IF v_mode='pickup' AND (v_area IS NOT NULL OR v_address IS NOT NULL OR v_dnotes IS NOT NULL) THEN
  RAISE EXCEPTION 'Invalid booking' USING ERRCODE='22023'; END IF;
 IF v_mode='delivery' AND (v_area IS NULL OR v_address IS NULL) THEN
  RAISE EXCEPTION 'Delivery needs an area and an address' USING ERRCODE='22023'; END IF;
 IF jsonb_typeof(p_payload->'lines') IS DISTINCT FROM 'array'
  OR jsonb_array_length(p_payload->'lines') NOT BETWEEN 1 AND 100
  OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_payload->'lines') x
   WHERE NOT app_private.tiffin_keys_ok(x,ARRAY['comboId','addonIds','quantity'])
    OR jsonb_typeof(x->'comboId') IS DISTINCT FROM 'string' OR x->>'comboId' !~ c_id_re
    OR app_private.tiffin_jint(x->'quantity',1,2147483647) IS NULL
    OR (x ? 'addonIds' AND (jsonb_typeof(x->'addonIds')<>'array' OR jsonb_array_length(x->'addonIds')>20
     OR EXISTS(SELECT 1 FROM jsonb_array_elements(x->'addonIds') a
       WHERE jsonb_typeof(a)<>'string' OR a#>>'{}' !~ c_id_re)
     OR jsonb_array_length(x->'addonIds')<>(SELECT count(DISTINCT a#>>'{}') FROM jsonb_array_elements(x->'addonIds') a))))
 THEN RAISE EXCEPTION 'Invalid booking' USING ERRCODE='22023'; END IF;

 -- ── 2. Token (free_menu_public + tiffin), then locks in the documented order ──
 SELECT rs.id,rs.organization_id INTO v_outlet,v_org
 FROM qr_codes q JOIN restaurants rs ON rs.id=q.restaurant_id JOIN organizations org ON org.id=rs.organization_id
 WHERE q.destination_token=p_token AND q.is_active AND rs.is_active AND rs.is_published AND org.is_active
  AND rs.outlet_type='tiffin' LIMIT 1;
 IF v_outlet IS NULL THEN RAISE EXCEPTION 'Menu unavailable' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM organizations WHERE id=v_org AND is_active FOR KEY SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Menu unavailable' USING ERRCODE='22023'; END IF;
 SELECT * INTO r FROM restaurants WHERE id=v_outlet AND organization_id=v_org AND is_active AND is_published
  AND outlet_type='tiffin' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Menu unavailable' USING ERRCODE='22023'; END IF;

 -- ── 3. Idempotency (same namespace and unique index as guest orders) ──
 PERFORM pg_advisory_xact_lock(hashtextextended(r.id||':'||v_key,0));
 SELECT * INTO prior FROM orders WHERE restaurant_id=r.id AND client_submission_key=v_key;
 IF FOUND THEN
  SELECT * INTO b FROM tiffin_bookings WHERE organization_id=r.organization_id AND outlet_id=r.id AND order_id=prior.id;
  IF NOT FOUND OR prior.request_hash IS DISTINCT FROM v_hash THEN
   RAISE EXCEPTION 'Submission key reused with different cart' USING ERRCODE='22023'; END IF;
  RETURN jsonb_build_object('bookingId',b.id,'orderId',prior.id,'trackingToken',prior.tracking_token,
   'orderNumber',prior.order_number,'status',prior.status,'totalMinor',prior.total_minor::text,
   'currency',prior.currency,'localDate',b.local_date::text,'slotKind',b.slot_kind,
   'fulfillmentMode',prior.fulfillment_mode,'isDuplicate',true);
 END IF;

 -- ── 4. Entitlement / Free intake (0079 rules, same helpers and lock as guest orders) ──
 IF NOT app_private.paid_ordering_active(r.organization_id) THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('free-intake:'||r.id,0));
  v_intake:=app_private.free_intake_state(r.id);
  IF v_intake='full' THEN
   RAISE EXCEPTION 'Free monthly order limit reached' USING ERRCODE='42501';
  ELSIF v_intake IS DISTINCT FROM 'open' THEN
   RAISE EXCEPTION 'Online ordering is not enabled for this outlet' USING ERRCODE='42501';
  END IF;
 END IF;
 IF NOT (v_mode=ANY(r.fulfillment_modes)) THEN
  RAISE EXCEPTION 'Unsupported fulfillment mode' USING ERRCODE='22023'; END IF;

 -- ── 5. Slot, window, cutoff (outlet-local, DST-correct instants; clock read after the lock wait) ──
 SELECT * INTO s FROM tiffin_slots WHERE organization_id=r.organization_id AND outlet_id=r.id AND kind=v_kind;
 IF NOT FOUND THEN RAISE EXCEPTION 'This meal is not available' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('tiffin-slot:'||s.id||':'||v_date::text,0));
 v_now:=p_now+(clock_timestamp()-v_entry);
 v_today:=(v_now AT TIME ZONE r.timezone)::date;
 IF v_date<v_today OR v_date>v_today+366 THEN
  RAISE EXCEPTION 'Booking date is outside the booking window' USING ERRCODE='22023'; END IF;
 SELECT * INTO s FROM tiffin_slots WHERE organization_id=r.organization_id AND outlet_id=r.id AND id=s.id
  AND enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'This meal is not available' USING ERRCODE='22023'; END IF;
 v_start:=(v_date::timestamp+make_interval(mins=>s.start_minute)) AT TIME ZONE r.timezone;
 v_end:=(v_date::timestamp+make_interval(mins=>s.end_minute)) AT TIME ZONE r.timezone;
 v_cutoff:=v_start-make_interval(mins=>s.cutoff_minutes_before);
 IF v_now>=v_cutoff THEN RAISE EXCEPTION 'Booking for this meal has closed' USING ERRCODE='22023'; END IF;

 -- ── 6. Offer (0117 rule) and live combos, locked in ascending id order ──
 v_offered:=ARRAY(SELECT jsonb_array_elements_text(
  app_private.tiffin_public_slot_day(r.organization_id,r.id,s.id,v_date)->'comboIds'));
 v_combo_ids:=ARRAY(SELECT DISTINCT x->>'comboId' FROM jsonb_array_elements(p_payload->'lines') x ORDER BY 1);
 IF NOT (v_combo_ids <@ v_offered) THEN
  RAISE EXCEPTION 'A selected meal is not offered for this date' USING ERRCODE='22023'; END IF;
 FOREACH v_cid IN ARRAY v_combo_ids LOOP
  PERFORM 1 FROM tiffin_combos WHERE organization_id=r.organization_id AND outlet_id=r.id AND id=v_cid
   AND NOT archived AND currency=r.currency FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'A selected meal is not offered for this date' USING ERRCODE='22023'; END IF;
 END LOOP;

 -- ── 7. Re-price with checked arithmetic ──
 FOR v_line IN SELECT x FROM jsonb_array_elements(p_payload->'lines') WITH ORDINALITY t(x,o) ORDER BY o LOOP
  SELECT * INTO cb FROM tiffin_combos
  WHERE organization_id=r.organization_id AND outlet_id=r.id AND id=v_line->>'comboId';
  v_qty:=app_private.tiffin_jint(v_line->'quantity',1,2147483647);
  v_addons:=ARRAY(SELECT a FROM jsonb_array_elements_text(COALESCE(v_line->'addonIds','[]'::jsonb)) a);
  SELECT count(*),COALESCE(sum(a.price_minor),0),
   COALESCE(jsonb_agg(jsonb_build_object('groupId','addons','groupName','Add-ons','optionId',a.id,
     'optionName',a.label,'priceMinor',a.price_minor) ORDER BY array_position(v_addons,a.id)),'[]'::jsonb)
  INTO v_found,v_addon_sum,v_options
  FROM tiffin_combo_addons a
  WHERE a.organization_id=r.organization_id AND a.outlet_id=r.id AND a.combo_id=cb.id AND a.id=ANY(v_addons);
  IF v_found<>cardinality(v_addons) THEN
   RAISE EXCEPTION 'A selected add-on is not available' USING ERRCODE='22023'; END IF;
  v_unit:=cb.price_minor+v_addon_sum;           -- <= 21 * 2147483647, fits bigint
  IF v_unit>2147483647 THEN RAISE EXCEPTION 'Order total too large' USING ERRCODE='22023'; END IF;
  v_line_total:=v_unit*v_qty;                    -- <= 2^31 * 2^31, fits bigint
  IF v_line_total>2147483647 THEN RAISE EXCEPTION 'Order total too large' USING ERRCODE='22023'; END IF;
  v_sum:=v_sum+v_line_total;                     -- each addend <= 2^31, checked every step
  IF v_sum>2147483647 THEN RAISE EXCEPTION 'Order total too large' USING ERRCODE='22023'; END IF;
  v_meals:=v_meals+v_qty;                        -- <= 100 * 2^31, fits bigint
  SELECT string_agg(i.label||' x'||i.quantity,', ' ORDER BY i.created_at,i.id) INTO v_summary
  FROM tiffin_combo_items i WHERE i.organization_id=r.organization_id AND i.outlet_id=r.id AND i.combo_id=cb.id;
  v_lines:=v_lines||jsonb_build_array(jsonb_build_object('comboId',cb.id,'name',cb.name,'unit',v_unit,
   'total',v_line_total,'quantity',v_qty,'options',v_options,'summary',v_summary));
 END LOOP;
 IF v_sum<>v_quoted THEN
  RAISE EXCEPTION 'The menu changed; please review your booking' USING ERRCODE='40001'; END IF;

 -- ── 8. Capacity (meals, live orders only) under the slot-day lock ──
 IF s.capacity IS NOT NULL THEN
  SELECT COALESCE(sum(bk.meals),0) INTO v_used
  FROM tiffin_bookings bk JOIN orders o ON o.restaurant_id=bk.outlet_id AND o.id=bk.order_id
  WHERE bk.organization_id=r.organization_id AND bk.outlet_id=r.id AND bk.slot_id=s.id AND bk.local_date=v_date
   AND o.status=ANY(c_live);
  IF v_used+v_meals>s.capacity THEN RAISE EXCEPTION 'This meal is sold out' USING ERRCODE='22023'; END IF;
 END IF;

 -- ── 9. Delivery area: same organization and outlet ──
 IF v_mode='delivery' THEN
  PERFORM 1 FROM tiffin_areas WHERE organization_id=r.organization_id AND outlet_id=r.id AND id=v_area;
  IF NOT FOUND THEN RAISE EXCEPTION 'Delivery area unavailable' USING ERRCODE='22023'; END IF;
 END IF;

 -- ── 10. Write the order, items, event, outbox, booking and zero-tax snapshot atomically ──
 v_id:='ord-'||gen_random_uuid()::text; v_tracking:='trk-'||gen_random_uuid()::text;
 -- Counter row first, then the outlet-wide sales-tax lock: the same order as guest orders and the POS.
 v_number:=app_private.next_order_number(r.id,v_date);
 -- Live sales tax: fail closed (0107 lock namespace). Raising rolls back the counter increment too.
 PERFORM pg_advisory_xact_lock(hashtextextended('outlet-sales-tax:'||r.id,0));
 SELECT * INTO pol FROM app_private.outlet_sales_tax_policies
 WHERE outlet_id=r.id AND organization_id=r.organization_id;
 IF FOUND AND pol.apply_to_orders AND pol.status='configured' THEN
  RAISE EXCEPTION 'Online booking is unavailable while sales tax is enabled for this outlet' USING ERRCODE='22023';
 END IF;
 -- Re-check the cutoff after the last lock wait.
 IF p_now+(clock_timestamp()-v_entry)>=v_cutoff THEN
  RAISE EXCEPTION 'Booking for this meal has closed' USING ERRCODE='22023'; END IF;
 PERFORM set_config('app.tiffin_booking','on:'||v_id,true);
 INSERT INTO orders(id,restaurant_id,table_id,customer_name,customer_phone,fulfillment_mode,requested_fulfillment_at,
  status,payment_status,currency,subtotal_minor,tax_minor,total_minor,subtotal_paise,tax_paise,total_paise,
  notes,client_submission_key,request_hash,tracking_token,expires_at,business_date,order_number,version)
 VALUES(v_id,r.id,NULL,v_name,v_phone,v_mode,v_start,'pending','unpaid',r.currency,v_sum,0,v_sum,v_sum,0,v_sum,
  v_notes,v_key,v_hash,v_tracking,v_end,v_date,v_number,1);
 PERFORM set_config('app.tiffin_booking','',true);
 INSERT INTO order_items(id,order_id,restaurant_id,menu_item_id,dish_id,variant_id,item_name,variant_name,
  selected_options,unit_price_minor,total_minor,unit_price_paise,total_paise,quantity,notes)
 SELECT gen_random_uuid()::text,v_id,r.id,NULL,l->>'comboId',NULL,l->>'name',NULL,l->'options',
  (l->>'unit')::integer,(l->>'total')::integer,(l->>'unit')::integer,(l->>'total')::integer,
  (l->>'quantity')::integer,NULLIF(l->>'summary','')
 FROM jsonb_array_elements(v_lines) WITH ORDINALITY t(l,o) ORDER BY o;
 INSERT INTO order_status_events(id,order_id,restaurant_id,from_status,to_status,status,note,actor_type)
 VALUES(gen_random_uuid()::text,v_id,r.id,NULL,'pending','pending','Booking submitted by guest','guest');
 INSERT INTO outbox_events(id,organization_id,outlet_id,type,schema_version,aggregate_version,payload)
 VALUES(gen_random_uuid()::text,r.organization_id,r.id,'order.created',1,1,
  jsonb_build_object('orderId',v_id,'orderNumber',v_number,'totalMinor',v_sum,'currency',r.currency));
 INSERT INTO tiffin_bookings(organization_id,outlet_id,order_id,slot_id,local_date,slot_kind,meals,cutoff_at,
  delivery_area_id,delivery_address,delivery_notes)
 VALUES(r.organization_id,r.id,v_id,s.id,v_date,s.kind,v_meals,v_cutoff,v_area,v_address,v_dnotes)
 RETURNING id INTO v_booking;
 -- Zero-tax snapshot exactly as guest orders get (policy not live, checked above under the same lock).
 PERFORM app_private.commit_order_sales_tax(r.id,v_id,NULL,v_sum,0);
 RETURN jsonb_build_object('bookingId',v_booking,'orderId',v_id,'trackingToken',v_tracking,'orderNumber',v_number,
  'status','pending','totalMinor',v_sum::text,'currency',r.currency,'localDate',v_date::text,'slotKind',s.kind,
  'fulfillmentMode',v_mode,'isDuplicate',false);
END $$;

CREATE FUNCTION app_private.tiffin_book(p_token text,p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 RETURN app_private.tiffin_book_at(p_token,p_payload,clock_timestamp());
END $$;

REVOKE ALL ON FUNCTION app_private.tiffin_book_at(text,jsonb,timestamptz),
 app_private.tiffin_book(text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.tiffin_book(text,jsonb) TO menuminute_app;
