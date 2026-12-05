-- 0120: Tiffin & Home-Chef Hub phase 3 (Task 5b). Redefines app_private.tiffin_public_week_at ADDITIVELY
-- (CREATE OR REPLACE, same signature, owner, SECURITY DEFINER, STABLE, search_path and ACL as 0117; the
-- wrapper app_private.tiffin_public_week(text,date,integer) is untouched and keeps its grants).
-- Every 0117 key is unchanged. New keys, so the public booking UI can offer delivery and pre-disable
-- closed or full meals instead of discovering both through a 409:
--   outlet.fulfillmentModes: the outlet's restaurants.fulfillment_modes restricted to pickup/delivery
--     (dine_in is never a tiffin booking mode), and 'delivery' only while at least one delivery area exists.
--   outlet.deliveryAreas: [{id,name}] (empty unless 'delivery' is one of the outlet's fulfillment_modes) ordered by lower(name),id, at most 100. tiffin_areas has no fee and no
--     active flag (0114), so nothing else exists to expose; no organization id, no timestamps.
--   slot.cutoffAt: the booking cutoff instant as UTC ISO-8601 (whole seconds), the exact expression
--     tiffin_book_at (0119 step 5) uses: ((date + start_minute) local) AT TIME ZONE tz - cutoff_minutes_before.
--   slot.soldOut: true when tiffin_slots.capacity is set and the live meals already booked for that slot-day
--     (orders pending/accepted/preparing/ready/collected, the 0119 rule) leave no room for even one more
--     meal, i.e. exactly when tiffin_book_at would refuse a one-meal booking. Neither the count nor the
--     capacity is exposed. Counts come from one grouped read over the requested date range, not a query per slot.
-- The function remains read-only, takes no locks and runs no dynamic SQL. Output never contains
-- organization ids, customer data or booking counts. Payload growth: at most 100 small area objects plus
-- two short fields per slot; combos are still embedded once.
-- Rollback: re-run the 0117 definition of app_private.tiffin_public_week_at(text,date,integer,timestamptz)
-- (CREATE OR REPLACE). No table, data or grant is changed by 0120.

CREATE OR REPLACE FUNCTION app_private.tiffin_public_week_at(p_token text,p_from date,p_days integer,p_now timestamptz)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r record; s record; v_today date; v_from date; d date; v_day jsonb; v_slots jsonb; v_days jsonb:='[]'::jsonb;
 v_ids text[]:='{}'::text[]; v_combos jsonb; v_areas jsonb; v_modes jsonb; v_used jsonb; v_cutoff timestamptz;
 v_full boolean;
 c_live constant text[]:=ARRAY['pending','accepted','preparing','ready','collected'];
BEGIN
 IF p_token IS NULL OR length(p_token) NOT BETWEEN 1 AND 128 OR p_days IS NULL OR p_days NOT BETWEEN 1 AND 14
  OR p_now IS NULL THEN RETURN NULL; END IF;
 SELECT rs.id,rs.organization_id,rs.name,rs.currency,rs.timezone,rs.fulfillment_modes INTO r
 FROM qr_codes q JOIN restaurants rs ON rs.id=q.restaurant_id JOIN organizations org ON org.id=rs.organization_id
 WHERE q.destination_token=p_token AND q.is_active AND rs.is_active AND rs.is_published AND org.is_active
  AND rs.outlet_type='tiffin' LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 v_today:=(p_now AT TIME ZONE r.timezone)::date;
 v_from:=COALESCE(p_from,v_today);
 IF v_from<v_today-1 OR v_from+(p_days-1)>v_today+366 THEN RETURN NULL; END IF;

 SELECT COALESCE(jsonb_agg(jsonb_build_object('id',a.id,'name',a.name) ORDER BY lower(a.name),a.id),'[]'::jsonb)
 INTO v_areas
 FROM (SELECT x.id,x.name FROM tiffin_areas x
   WHERE x.organization_id=r.organization_id AND x.outlet_id=r.id AND 'delivery'=ANY(r.fulfillment_modes)
   ORDER BY lower(x.name),x.id LIMIT 100) a;
 SELECT COALESCE(jsonb_agg(m ORDER BY m='delivery'),'[]'::jsonb) INTO v_modes
 FROM unnest(ARRAY['pickup','delivery']) m
 WHERE m=ANY(r.fulfillment_modes) AND (m<>'delivery' OR jsonb_array_length(v_areas)>0);

 -- Live meals per capacity-limited slot-day in the requested range: one grouped read (0119 step 8 rule).
 SELECT COALESCE(jsonb_object_agg(g.k,g.n),'{}'::jsonb) INTO v_used
 FROM (SELECT bk.slot_id||'|'||bk.local_date::text AS k,sum(bk.meals) AS n
   FROM tiffin_bookings bk
   JOIN tiffin_slots t ON t.organization_id=bk.organization_id AND t.outlet_id=bk.outlet_id AND t.id=bk.slot_id
    AND t.capacity IS NOT NULL
   JOIN orders o ON o.restaurant_id=bk.outlet_id AND o.id=bk.order_id
   WHERE bk.organization_id=r.organization_id AND bk.outlet_id=r.id
    AND bk.local_date BETWEEN v_from AND v_from+(p_days-1) AND o.status=ANY(c_live)
   GROUP BY bk.slot_id,bk.local_date) g;

 FOR i IN 0..p_days-1 LOOP
  d:=v_from+i;
  v_slots:='{}'::jsonb;
  FOR s IN SELECT t.id,t.kind,t.start_minute,t.end_minute,t.cutoff_minutes_before,t.capacity FROM tiffin_slots t
   WHERE t.organization_id=r.organization_id AND t.outlet_id=r.id AND t.enabled ORDER BY t.kind='dinner',t.id LOOP
   v_day:=app_private.tiffin_public_slot_day(r.organization_id,r.id,s.id,d);
   v_ids:=v_ids||ARRAY(SELECT jsonb_array_elements_text(v_day->'comboIds'));
   -- Same expression as tiffin_book_at (0119): real instant, DST-correct.
   v_cutoff:=((d::timestamp+make_interval(mins=>s.start_minute)) AT TIME ZONE r.timezone)
    -make_interval(mins=>s.cutoff_minutes_before);
   v_full:=s.capacity IS NOT NULL AND COALESCE((v_used->>(s.id||'|'||d::text))::bigint,0)+1>s.capacity;
   v_slots:=v_slots||jsonb_build_object(s.kind,jsonb_build_object('kind',s.kind,'startMinute',s.start_minute,
    'endMinute',s.end_minute,'closed',v_day->'closed',
    'open',NOT (v_day->>'closed')::boolean AND jsonb_array_length(v_day->'comboIds')>0,
    'comboIds',v_day->'comboIds',
    'cutoffAt',to_char(v_cutoff AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'soldOut',v_full));
  END LOOP;
  v_days:=v_days||jsonb_build_array(jsonb_build_object('localDate',d::text,'weekday',EXTRACT(DOW FROM d)::integer,
   'slots',v_slots));
 END LOOP;
 SELECT COALESCE(jsonb_object_agg(u.id,u.combo),'{}'::jsonb) INTO v_combos
 FROM (SELECT x.id,app_private.tiffin_public_combo(r.organization_id,r.id,x.id) AS combo
   FROM (SELECT DISTINCT unnest(v_ids) AS id) x) u
 WHERE u.combo IS NOT NULL;
 RETURN jsonb_build_object('outlet',jsonb_build_object('id',r.id,'name',r.name,'currency',r.currency,
  'timezone',r.timezone,'fulfillmentModes',v_modes,'deliveryAreas',v_areas),
  'today',v_today::text,'combos',v_combos,'days',v_days);
END $$;
