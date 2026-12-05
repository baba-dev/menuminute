-- 0123: Tiffin & Home-Chef Hub phase 3 (Task 8) share links and address retention. Adds one table and six
-- functions; changes no existing table, constraint, function, grant or RLS setting.
-- * tiffin_share_links: one revocable link per (outlet, slot, local date, view). Only a SHA-256 hash of the
--   token is stored; the plain token is returned exactly once by tiffin_share_create. RLS is enabled and all
--   privileges are revoked from PUBLIC and every runtime role: access is only through the functions below.
-- * app_private.tiffin_share_create/revoke/list(p_outlet,...) (menuminute_app): require tiffin_can(...,'write')
--   AND the Ordering entitlement (ordering.new or community edition); an audit row is written in the same
--   transaction; at most 50 non-revoked, non-expired links per outlet. A link expires 6 hours after the slot's
--   end on its local date (DST-correct) and is refused if that instant has already passed.
-- * app_private.tiffin_share_read(p_token) (menuminute_app, anonymous): hashes the token and returns the
--   chosen view's data via the authorization-free tiffin_job_card_core, or NULL for EVERY non-match (unknown,
--   expired, revoked, inactive outlet or organization, non-tiffin outlet, entitlement lapsed). Prep returns totals
--   only; packing returns first names and combo lines (no notes, no phone, no address); route returns stops
--   with address, phone and delivery notes. No organization id is returned.
-- * app_private.tiffin_scrub_addresses(p_days) (menuminute_worker only): nulls delivery_address and
--   delivery_notes of tiffin bookings and customer_phone of their orders once the booking date is more than
--   p_days (30..3650) days old. Idempotent; one audit row per affected outlet carries the counts only. Totals,
--   order numbers, item snapshots and customer names are kept.
-- Rollback: DROP FUNCTION app_private.tiffin_scrub_addresses(integer), tiffin_share_read(text),
-- tiffin_share_list(text), tiffin_share_revoke(text,text), tiffin_share_create(text,jsonb) and then DROP TABLE
-- tiffin_share_links; the scrub is not reversible (the data is gone by design).

CREATE TABLE tiffin_share_links (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  organization_id text NOT NULL REFERENCES organizations(id),
  outlet_id text NOT NULL,
  slot_id text NOT NULL,
  local_date date NOT NULL,
  view text NOT NULL CONSTRAINT tiffin_share_links_view_check CHECK (view IN ('prep','packing','route')),
  token_hash text NOT NULL CONSTRAINT tiffin_share_links_hash_check CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT tiffin_share_links_hash_key UNIQUE (token_hash),
  CONSTRAINT tiffin_share_links_outlet_fkey FOREIGN KEY (organization_id,outlet_id)
    REFERENCES restaurants(organization_id,id),
  CONSTRAINT tiffin_share_links_slot_fkey FOREIGN KEY (organization_id,outlet_id,slot_id)
    REFERENCES tiffin_slots(organization_id,outlet_id,id)
);
CREATE INDEX tiffin_share_links_outlet_idx ON tiffin_share_links(organization_id,outlet_id,expires_at);
ALTER TABLE tiffin_share_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON tiffin_share_links FROM PUBLIC,menuminute_app,menuminute_worker,menuminute_billing;

CREATE FUNCTION app_private.tiffin_share_create(p_outlet text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_org text; v_tz text; v_date date; v_kind text; v_view text; s tiffin_slots%ROWTYPE;
 v_token text; v_expires timestamptz; l tiffin_share_links%ROWTYPE; v_after jsonb;
BEGIN
 IF NOT app_private.tiffin_can(p_outlet,'write') THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('tiffin:'||p_outlet,0));
 IF NOT app_private.tiffin_can(p_outlet,'write') THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE='42501'; END IF;
 SELECT organization_id,timezone INTO v_org,v_tz FROM restaurants WHERE id=p_outlet;
 IF NOT (app_private.entitlement_allowed(v_org,'ordering.new') OR app_private.is_community_edition())
  THEN RAISE EXCEPTION 'Share links need the Ordering plan' USING ERRCODE='22023'; END IF;
 IF NOT app_private.tiffin_keys_ok(p,ARRAY['date','slot','view']) THEN
  RAISE EXCEPTION 'Invalid share link' USING ERRCODE='22023'; END IF;
 v_date:=app_private.tiffin_jdate(p->'date');
 v_kind:=CASE WHEN jsonb_typeof(p->'slot')='string' AND p->>'slot' IN ('lunch','dinner') THEN p->>'slot' END;
 v_view:=CASE WHEN jsonb_typeof(p->'view')='string' AND p->>'view' IN ('prep','packing','route') THEN p->>'view' END;
 IF v_date IS NULL OR v_kind IS NULL OR v_view IS NULL THEN
  RAISE EXCEPTION 'Invalid share link' USING ERRCODE='22023'; END IF;
 SELECT * INTO s FROM tiffin_slots WHERE organization_id=v_org AND outlet_id=p_outlet AND kind=v_kind;
 IF NOT FOUND THEN RAISE EXCEPTION 'Slot not configured' USING ERRCODE='22023'; END IF;
 v_expires:=((v_date::timestamp+make_interval(mins=>s.end_minute)) AT TIME ZONE v_tz)+interval '6 hours';
 IF v_expires<=clock_timestamp() OR v_expires>clock_timestamp()+interval '60 days' THEN
  RAISE EXCEPTION 'Invalid share link' USING ERRCODE='22023'; END IF;
 IF (SELECT count(*) FROM tiffin_share_links x WHERE x.organization_id=v_org AND x.outlet_id=p_outlet
   AND x.revoked_at IS NULL AND x.expires_at>clock_timestamp())>=50
  THEN RAISE EXCEPTION 'Share link limit reached' USING ERRCODE='22023'; END IF;
 -- 244 random bits from two version-4 UUIDs; only the hash is stored.
 v_token:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
 INSERT INTO tiffin_share_links(organization_id,outlet_id,slot_id,local_date,view,token_hash,expires_at,created_by)
 VALUES(v_org,p_outlet,s.id,v_date,v_view,encode(sha256(convert_to(v_token,'UTF8')),'hex'),v_expires,
  NULLIF(current_setting('app.actor_id',true),'')) RETURNING * INTO l;
 v_after:=jsonb_build_object('id',l.id,'date',l.local_date::text,'slot',v_kind,'view',l.view,
  'expiresAt',to_char(l.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'));
 PERFORM app_private.tiffin_audit(p_outlet,'tiffin.share.create','tiffin_share_link',l.id,NULL,v_after);
 RETURN v_after||jsonb_build_object('token',v_token);
END $$;

CREATE FUNCTION app_private.tiffin_share_revoke(p_outlet text,p_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_org text; l tiffin_share_links%ROWTYPE;
BEGIN
 IF NOT app_private.tiffin_can(p_outlet,'write') THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE='42501'; END IF;
 IF p_id IS NULL OR length(p_id) NOT BETWEEN 1 AND 64 THEN RAISE EXCEPTION 'Invalid share link' USING ERRCODE='22023'; END IF;
 SELECT organization_id INTO v_org FROM restaurants WHERE id=p_outlet;
 UPDATE tiffin_share_links SET revoked_at=COALESCE(revoked_at,clock_timestamp())
  WHERE organization_id=v_org AND outlet_id=p_outlet AND id=p_id RETURNING * INTO l;
 IF NOT FOUND THEN RAISE EXCEPTION 'Share link not allowed' USING ERRCODE='22023'; END IF;
 PERFORM app_private.tiffin_audit(p_outlet,'tiffin.share.revoke','tiffin_share_link',l.id,NULL,
  jsonb_build_object('id',l.id));
 RETURN jsonb_build_object('id',l.id,'revoked',true);
END $$;

CREATE FUNCTION app_private.tiffin_share_list(p_outlet text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_org text;
BEGIN
 IF NOT app_private.tiffin_can(p_outlet,'write') THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE='42501'; END IF;
 SELECT organization_id INTO v_org FROM restaurants WHERE id=p_outlet;
 RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',l.id,'date',l.local_date::text,'slot',sl.kind,
   'view',l.view,'expiresAt',to_char(l.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
   'revoked',l.revoked_at IS NOT NULL,'expired',l.expires_at<=clock_timestamp())
   ORDER BY l.local_date DESC,sl.kind,l.created_at DESC,l.id)
  FROM tiffin_share_links l JOIN tiffin_slots sl ON sl.organization_id=l.organization_id
   AND sl.outlet_id=l.outlet_id AND sl.id=l.slot_id
  WHERE l.organization_id=v_org AND l.outlet_id=p_outlet AND l.expires_at>clock_timestamp()-interval '7 days'),
  '[]'::jsonb);
END $$;

CREATE FUNCTION app_private.tiffin_share_read(p_token text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE l tiffin_share_links%ROWTYPE; r restaurants%ROWTYPE; v_kind text; v_card jsonb; v_out jsonb;
BEGIN
 IF p_token IS NULL OR p_token !~ '^[0-9a-f]{64}$' THEN RETURN NULL; END IF;
 SELECT * INTO l FROM tiffin_share_links
  WHERE token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex')
   AND revoked_at IS NULL AND expires_at>clock_timestamp();
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT x.* INTO r FROM restaurants x JOIN organizations o ON o.id=x.organization_id
  WHERE x.id=l.outlet_id AND x.organization_id=l.organization_id AND x.is_active AND o.is_active
   AND x.outlet_type='tiffin';
 IF NOT FOUND THEN RETURN NULL; END IF;
 -- entitlement_allowed needs a signed-in member; an anonymous reader checks the grant itself (same predicate).
 IF NOT (app_private.is_community_edition() OR EXISTS(SELECT 1 FROM entitlement_grants g
   WHERE g.organization_id=l.organization_id AND g.capability='ordering.new' AND g.revoked_at IS NULL
    AND g.starts_at<=statement_timestamp() AND g.ends_at>statement_timestamp()))
  THEN RETURN NULL; END IF;
 SELECT kind INTO v_kind FROM tiffin_slots WHERE organization_id=l.organization_id AND outlet_id=l.outlet_id AND id=l.slot_id;
 v_card:=app_private.tiffin_job_card_core(l.organization_id,l.outlet_id,l.local_date,v_kind,clock_timestamp(),l.view='route');
 v_out:=jsonb_build_object('view',l.view,'date',l.local_date::text,'slotKind',v_kind,'outletName',r.name,
  'locked',v_card->'locked','cutoffAt',v_card->'cutoffAt','meals',v_card->'meals','bookingCount',v_card->'bookingCount',
  'pendingCount',v_card->'pendingCount','truncated',v_card->'truncated','prepStale',v_card->'prepStale',
  'currency',r.currency);
 IF l.view='prep' THEN
  RETURN v_out||jsonb_build_object('prep',v_card->'prep');
 ELSIF l.view='packing' THEN
  RETURN v_out||jsonb_build_object('packing',COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'orderNumber',e->'orderNumber','customerName',to_jsonb(NULLIF(split_part(COALESCE(e->>'customerName',''),' ',1),'')),
    'lines',e->'lines','fulfillmentMode',e->'fulfillmentMode','pending',e->'pending') ORDER BY ord)
   FROM jsonb_array_elements(v_card->'packing') WITH ORDINALITY t(e,ord)),'[]'::jsonb));
 END IF;
 RETURN v_out||jsonb_build_object('route',v_card->'route');
END $$;

CREATE FUNCTION app_private.tiffin_scrub_addresses(p_days integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_cutoff date; v_bookings bigint:=0; v_phones bigint:=0; v_outlets bigint:=0; rec record;
BEGIN
 IF p_days IS NULL OR p_days<30 OR p_days>3650 THEN RAISE EXCEPTION 'Invalid retention' USING ERRCODE='22023'; END IF;
 v_cutoff:=(clock_timestamp() AT TIME ZONE 'UTC')::date-p_days;
 FOR rec IN
  WITH b AS (UPDATE tiffin_bookings SET delivery_address=NULL,delivery_notes=NULL
    WHERE local_date<v_cutoff AND (delivery_address IS NOT NULL OR delivery_notes IS NOT NULL)
    RETURNING outlet_id),
  p AS (UPDATE orders o SET customer_phone=NULL FROM tiffin_bookings bk
    WHERE bk.outlet_id=o.restaurant_id AND bk.order_id=o.id AND bk.local_date<v_cutoff AND o.customer_phone IS NOT NULL
    RETURNING o.restaurant_id outlet_id)
  SELECT outlet_id,sum(bk_n) bookings,sum(ph_n) phones FROM (
   SELECT outlet_id,count(*) bk_n,0 ph_n FROM b GROUP BY outlet_id
   UNION ALL SELECT outlet_id,0,count(*) FROM p GROUP BY outlet_id) u GROUP BY outlet_id
 LOOP
  v_bookings:=v_bookings+rec.bookings; v_phones:=v_phones+rec.phones; v_outlets:=v_outlets+1;
  INSERT INTO audit_logs(id,user_id,restaurant_id,action,resource_type,resource_id,after)
  VALUES(gen_random_uuid()::text,NULL,rec.outlet_id,'tiffin.address.scrub','tiffin_booking',rec.outlet_id,
   jsonb_build_object('days',p_days,'bookings',rec.bookings,'phones',rec.phones)::text);
 END LOOP;
 RETURN jsonb_build_object('days',p_days,'outlets',v_outlets,'bookings',v_bookings,'phones',v_phones);
END $$;

REVOKE ALL ON FUNCTION app_private.tiffin_share_create(text,jsonb),app_private.tiffin_share_revoke(text,text),
 app_private.tiffin_share_list(text),app_private.tiffin_share_read(text),app_private.tiffin_scrub_addresses(integer)
 FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.tiffin_share_create(text,jsonb),app_private.tiffin_share_revoke(text,text),
 app_private.tiffin_share_list(text),app_private.tiffin_share_read(text) TO menuminute_app;
GRANT EXECUTE ON FUNCTION app_private.tiffin_scrub_addresses(integer) TO menuminute_worker;
