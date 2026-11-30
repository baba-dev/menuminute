-- 0124: Tiffin & Home-Chef Hub phase 4 (Task 2-3) owner-managed customers and the append-only prepaid ledger.
-- Adds two RLS-locked tables and SECURITY DEFINER functions; changes no existing table, constraint, function,
-- grant or RLS setting.
-- * tiffin_customers: name, E.164 phone, optional area/address/notes, status active|archived|erased, and a SHA-256
--   hash of the private-link token (the token itself is returned once by tiffin_customer_link_issue).
--   Erasing a customer clears name, phone, address, notes and the token hash in place and keeps the row id so ledger
--   rows keep a valid reference.
-- * tiffin_ledger_entries: APPEND-ONLY. kind top_up | meal_deduction | reversal | adjustment, signed amount_minor,
--   a fixed reason_code (no free text, so a row can never hold personal data) and a per-outlet idempotency key.
--   A trigger rejects UPDATE, DELETE and TRUNCATE for every role (including the table owner); an entry can be
--   reversed at most once (unique reverses_entry_id). The balance is always derived: sum(amount_minor).
--   The ledger is a record the owner keeps: it is not an invoice, a tax document or a payment.
-- Authorization: every owner function calls tiffin_can(...,'write') first (42501 'Not allowed') and, for writes, the
-- Ordering entitlement (ordering.new or community edition; 22023 'Subscriptions need the Ordering plan'); reads stay
-- allowed after an entitlement lapse so an owner can still export. Writes take the per-outlet tiffin advisory lock,
-- scope every lookup by organization_id AND outlet_id, and write one audit_logs row in the same transaction.
-- Grants: owner functions are executable by menuminute_app only.
-- Rollback: DROP FUNCTION the functions below (app_private.tiffin_dues_read(text), tiffin_ledger_read(text,text),
-- tiffin_ledger_add(text,jsonb), tiffin_customer_link_revoke(text,text), tiffin_customer_link_issue(text,text),
-- tiffin_customer_list(text), tiffin_customer_erase(text,text), tiffin_customer_archive(text,text,boolean),
-- tiffin_customer_save(text,jsonb), tiffin_entitled(text), tiffin_ledger_immutable()), then DROP TABLE
-- tiffin_ledger_entries and tiffin_customers. Ledger rows cannot be removed while the table exists by design.

CREATE TABLE tiffin_customers (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  organization_id text NOT NULL REFERENCES organizations(id),
  outlet_id text NOT NULL,
  name text NOT NULL CONSTRAINT tiffin_customers_name_check CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  phone text,
  area_id text,
  address text CONSTRAINT tiffin_customers_address_check CHECK (address IS NULL OR length(address) BETWEEN 1 AND 300),
  notes text CONSTRAINT tiffin_customers_notes_check CHECK (notes IS NULL OR length(notes) BETWEEN 1 AND 300),
  status text NOT NULL DEFAULT 'active' CONSTRAINT tiffin_customers_status_check CHECK (status IN ('active','archived','erased')),
  link_token_hash text CONSTRAINT tiffin_customers_hash_check CHECK (link_token_hash IS NULL OR link_token_hash ~ '^[0-9a-f]{64}$'),
  link_rotated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT tiffin_customers_phone_check CHECK ((status='erased' AND phone IS NULL) OR (status<>'erased' AND phone ~ '^\+[1-9][0-9]{7,14}$')),
  CONSTRAINT tiffin_customers_org_id_key UNIQUE (organization_id,id),
  CONSTRAINT tiffin_customers_org_outlet_id_key UNIQUE (organization_id,outlet_id,id),
  CONSTRAINT tiffin_customers_hash_key UNIQUE (link_token_hash),
  CONSTRAINT tiffin_customers_outlet_fkey FOREIGN KEY (organization_id,outlet_id)
    REFERENCES restaurants(organization_id,id),
  CONSTRAINT tiffin_customers_area_fkey FOREIGN KEY (organization_id,outlet_id,area_id)
    REFERENCES tiffin_areas(organization_id,outlet_id,id) ON DELETE SET NULL (area_id)
);
CREATE UNIQUE INDEX tiffin_customers_phone_key ON tiffin_customers(outlet_id,phone) WHERE status='active';
CREATE INDEX tiffin_customers_outlet_idx ON tiffin_customers(organization_id,outlet_id,status);
ALTER TABLE tiffin_customers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON tiffin_customers FROM PUBLIC,menuminute_app,menuminute_worker,menuminute_billing;

CREATE TABLE tiffin_ledger_entries (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  organization_id text NOT NULL REFERENCES organizations(id),
  outlet_id text NOT NULL,
  customer_id text NOT NULL,
  kind text NOT NULL CONSTRAINT tiffin_ledger_kind_check CHECK (kind IN ('top_up','meal_deduction','reversal','adjustment')),
  amount_minor bigint NOT NULL,
  currency text NOT NULL,
  booking_id text,
  reverses_entry_id text,
  reason_code text NOT NULL CONSTRAINT tiffin_ledger_reason_check
    CHECK (reason_code IN ('cash','upi','bank','other_payment','meal','correction','refund','goodwill','skip','other')),
  idempotency_key text NOT NULL CONSTRAINT tiffin_ledger_key_check CHECK (length(idempotency_key) BETWEEN 1 AND 128),
  actor_id text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT tiffin_ledger_amount_check CHECK (abs(amount_minor) <= 100000000000 AND amount_minor <> 0
    AND (kind<>'top_up' OR amount_minor>0) AND (kind<>'meal_deduction' OR amount_minor<0)),
  CONSTRAINT tiffin_ledger_reversal_check CHECK ((kind='reversal') = (reverses_entry_id IS NOT NULL)),
  CONSTRAINT tiffin_ledger_org_outlet_id_key UNIQUE (organization_id,outlet_id,id),
  CONSTRAINT tiffin_ledger_key_key UNIQUE (outlet_id,idempotency_key),
  CONSTRAINT tiffin_ledger_customer_fkey FOREIGN KEY (organization_id,outlet_id,customer_id)
    REFERENCES tiffin_customers(organization_id,outlet_id,id),
  CONSTRAINT tiffin_ledger_reverses_fkey FOREIGN KEY (organization_id,outlet_id,reverses_entry_id)
    REFERENCES tiffin_ledger_entries(organization_id,outlet_id,id)
);
CREATE UNIQUE INDEX tiffin_ledger_reversed_once_key ON tiffin_ledger_entries(reverses_entry_id) WHERE reverses_entry_id IS NOT NULL;
CREATE INDEX tiffin_ledger_customer_idx ON tiffin_ledger_entries(organization_id,outlet_id,customer_id,created_at);
ALTER TABLE tiffin_ledger_entries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON tiffin_ledger_entries FROM PUBLIC,menuminute_app,menuminute_worker,menuminute_billing;

CREATE FUNCTION app_private.tiffin_ledger_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN RAISE EXCEPTION 'Ledger entries are append-only' USING ERRCODE='42501'; END $$;
REVOKE ALL ON FUNCTION app_private.tiffin_ledger_immutable() FROM PUBLIC;
CREATE TRIGGER tiffin_ledger_no_change BEFORE UPDATE OR DELETE ON tiffin_ledger_entries
 FOR EACH ROW EXECUTE FUNCTION app_private.tiffin_ledger_immutable();
CREATE TRIGGER tiffin_ledger_no_truncate BEFORE TRUNCATE ON tiffin_ledger_entries
 FOR EACH STATEMENT EXECUTE FUNCTION app_private.tiffin_ledger_immutable();

CREATE FUNCTION app_private.tiffin_entitled(p_org text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app_private.entitlement_allowed(p_org,'ordering.new') OR app_private.is_community_edition()
$$;

-- ── Customers ──────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION app_private.tiffin_customer_save(p_outlet text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_org text; v_id text; v_name text; v_phone text; v_area text; v_address text; v_notes text;
 c tiffin_customers%ROWTYPE; v_before jsonb; v_after jsonb;
BEGIN
 IF NOT app_private.tiffin_can(p_outlet,'write') THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('tiffin:'||p_outlet,0));
 IF NOT app_private.tiffin_can(p_outlet,'write') THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE='42501'; END IF;
 SELECT organization_id INTO v_org FROM restaurants WHERE id=p_outlet;
 IF NOT app_private.tiffin_entitled(v_org) THEN RAISE EXCEPTION 'Subscriptions need the Ordering plan' USING ERRCODE='22023'; END IF;
 IF NOT app_private.tiffin_keys_ok(p,ARRAY['id','name','phone','areaId','address','notes']) THEN
  RAISE EXCEPTION 'Invalid customer' USING ERRCODE='22023'; END IF;
 v_name:=app_private.tiffin_jlabel(p->'name',80);
 IF jsonb_typeof(p->'phone')='string' AND p->>'phone' ~ '^\+[1-9][0-9]{7,14}$' THEN v_phone:=p->>'phone'; END IF;
 IF v_name IS NULL OR v_phone IS NULL THEN RAISE EXCEPTION 'Invalid customer' USING ERRCODE='22023'; END IF;
 IF jsonb_typeof(p->'areaId')='string' THEN v_area:=app_private.tiffin_jid(p->'areaId');
  IF v_area IS NULL THEN RAISE EXCEPTION 'Invalid customer' USING ERRCODE='22023'; END IF;
 ELSIF COALESCE(jsonb_typeof(p->'areaId'),'null')<>'null' THEN RAISE EXCEPTION 'Invalid customer' USING ERRCODE='22023'; END IF;
 IF jsonb_typeof(p->'address')='string' THEN v_address:=app_private.tiffin_jlabel(p->'address',300);
  IF v_address IS NULL AND length(btrim(p->>'address'))>0 THEN RAISE EXCEPTION 'Invalid customer' USING ERRCODE='22023'; END IF;
 ELSIF COALESCE(jsonb_typeof(p->'address'),'null')<>'null' THEN RAISE EXCEPTION 'Invalid customer' USING ERRCODE='22023'; END IF;
 IF jsonb_typeof(p->'notes')='string' THEN
  IF length(p->>'notes')>300 THEN RAISE EXCEPTION 'Invalid customer' USING ERRCODE='22023'; END IF;
  v_notes:=NULLIF(btrim(p->>'notes'),'');
 ELSIF COALESCE(jsonb_typeof(p->'notes'),'null')<>'null' THEN RAISE EXCEPTION 'Invalid customer' USING ERRCODE='22023'; END IF;
 IF v_area IS NOT NULL AND NOT EXISTS(SELECT 1 FROM tiffin_areas a WHERE a.organization_id=v_org AND a.outlet_id=p_outlet AND a.id=v_area)
  THEN RAISE EXCEPTION 'Invalid customer' USING ERRCODE='22023'; END IF;
 IF p ? 'id' THEN
  v_id:=app_private.tiffin_jid(p->'id');
  IF v_id IS NULL THEN RAISE EXCEPTION 'Invalid customer' USING ERRCODE='22023'; END IF;
  SELECT * INTO c FROM tiffin_customers WHERE organization_id=v_org AND outlet_id=p_outlet AND id=v_id AND status<>'erased' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Customer not allowed' USING ERRCODE='22023'; END IF;
  IF c.status='active' AND EXISTS(SELECT 1 FROM tiffin_customers x WHERE x.outlet_id=p_outlet AND x.phone=v_phone AND x.status='active' AND x.id<>v_id)
   THEN RAISE EXCEPTION 'Customer already exists' USING ERRCODE='22023'; END IF;
  v_before:=jsonb_build_object('id',c.id,'status',c.status,'areaId',c.area_id);
  UPDATE tiffin_customers SET name=v_name,phone=v_phone,area_id=v_area,address=v_address,notes=v_notes,updated_at=clock_timestamp()
   WHERE organization_id=v_org AND outlet_id=p_outlet AND id=v_id RETURNING * INTO c;
 ELSE
  IF EXISTS(SELECT 1 FROM tiffin_customers x WHERE x.outlet_id=p_outlet AND x.phone=v_phone AND x.status='active')
   THEN RAISE EXCEPTION 'Customer already exists' USING ERRCODE='22023'; END IF;
  IF (SELECT count(*) FROM tiffin_customers x WHERE x.organization_id=v_org AND x.outlet_id=p_outlet AND x.status<>'erased')>=1000
   THEN RAISE EXCEPTION 'Customer limit reached' USING ERRCODE='22023'; END IF;
  INSERT INTO tiffin_customers(organization_id,outlet_id,name,phone,area_id,address,notes)
  VALUES(v_org,p_outlet,v_name,v_phone,v_area,v_address,v_notes) RETURNING * INTO c;
 END IF;
 v_after:=jsonb_build_object('id',c.id,'status',c.status,'areaId',c.area_id);
 PERFORM app_private.tiffin_audit(p_outlet,'tiffin.customer.save','tiffin_customer',c.id,v_before,v_after);
 RETURN jsonb_build_object('id',c.id,'name',c.name,'phone',c.phone,'areaId',c.area_id,'address',c.address,
  'notes',c.notes,'status',c.status);
END $$;

CREATE FUNCTION app_private.tiffin_customer_archive(p_outlet text,p_id text,p_archived boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_org text; c tiffin_customers%ROWTYPE; v_status text;
BEGIN
 IF NOT app_private.tiffin_can(p_outlet,'write') THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('tiffin:'||p_outlet,0));
 IF NOT app_private.tiffin_can(p_outlet,'write') THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE='42501'; END IF;
 SELECT organization_id INTO v_org FROM restaurants WHERE id=p_outlet;
 IF p_archived IS NULL OR p_id IS NULL OR length(p_id) NOT BETWEEN 1 AND 64 THEN RAISE EXCEPTION 'Invalid customer' USING ERRCODE='22023'; END IF;
 SELECT * INTO c FROM tiffin_customers WHERE organization_id=v_org AND outlet_id=p_outlet AND id=p_id AND status<>'erased' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Customer not allowed' USING ERRCODE='22023'; END IF;
 v_status:=CASE WHEN p_archived THEN 'archived' ELSE 'active' END;
 IF NOT p_archived AND EXISTS(SELECT 1 FROM tiffin_customers x WHERE x.outlet_id=p_outlet AND x.phone=c.phone AND x.status='active' AND x.id<>c.id)
  THEN RAISE EXCEPTION 'Customer already exists' USING ERRCODE='22023'; END IF;
 UPDATE tiffin_customers SET status=v_status,link_token_hash=CASE WHEN p_archived THEN NULL ELSE link_token_hash END,
  updated_at=clock_timestamp() WHERE organization_id=v_org AND outlet_id=p_outlet AND id=p_id;
 PERFORM app_private.tiffin_audit(p_outlet,'tiffin.customer.archive','tiffin_customer',p_id,NULL,jsonb_build_object('status',v_status));
 RETURN jsonb_build_object('id',p_id,'status',v_status);
END $$;

CREATE FUNCTION app_private.tiffin_customer_erase(p_outlet text,p_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_org text; c tiffin_customers%ROWTYPE;
BEGIN
 IF NOT app_private.tiffin_can(p_outlet,'write') THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('tiffin:'||p_outlet,0));
 IF NOT app_private.tiffin_can(p_outlet,'write') THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE='42501'; END IF;
 SELECT organization_id INTO v_org FROM restaurants WHERE id=p_outlet;
 IF p_id IS NULL OR length(p_id) NOT BETWEEN 1 AND 64 THEN RAISE EXCEPTION 'Invalid customer' USING ERRCODE='22023'; END IF;
 SELECT * INTO c FROM tiffin_customers WHERE organization_id=v_org AND outlet_id=p_outlet AND id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Customer not allowed' USING ERRCODE='22023'; END IF;
 UPDATE tiffin_customers SET name='Erased customer',phone=NULL,address=NULL,notes=NULL,area_id=NULL,status='erased',
  link_token_hash=NULL,updated_at=clock_timestamp() WHERE organization_id=v_org AND outlet_id=p_outlet AND id=p_id;
 PERFORM app_private.tiffin_audit(p_outlet,'tiffin.customer.erase','tiffin_customer',p_id,NULL,jsonb_build_object('status','erased'));
 RETURN jsonb_build_object('id',p_id,'status','erased');
END $$;

CREATE FUNCTION app_private.tiffin_customer_list(p_outlet text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_org text;
BEGIN
 IF NOT app_private.tiffin_can(p_outlet,'write') THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE='42501'; END IF;
 SELECT organization_id INTO v_org FROM restaurants WHERE id=p_outlet;
 RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'phone',c.phone,'areaId',c.area_id,
   'address',c.address,'notes',c.notes,'status',c.status,'hasLink',c.link_token_hash IS NOT NULL,
   'balanceMinor',COALESCE((SELECT sum(l.amount_minor) FROM tiffin_ledger_entries l
     WHERE l.organization_id=c.organization_id AND l.outlet_id=c.outlet_id AND l.customer_id=c.id),0)::text)
   ORDER BY (c.status='active') DESC,lower(c.name),c.id)
  FROM tiffin_customers c WHERE c.organization_id=v_org AND c.outlet_id=p_outlet AND c.status<>'erased'),'[]'::jsonb);
END $$;

CREATE FUNCTION app_private.tiffin_customer_link_issue(p_outlet text,p_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_org text; v_token text;
BEGIN
 IF NOT app_private.tiffin_can(p_outlet,'write') THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('tiffin:'||p_outlet,0));
 IF NOT app_private.tiffin_can(p_outlet,'write') THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE='42501'; END IF;
 SELECT organization_id INTO v_org FROM restaurants WHERE id=p_outlet;
 IF NOT app_private.tiffin_entitled(v_org) THEN RAISE EXCEPTION 'Subscriptions need the Ordering plan' USING ERRCODE='22023'; END IF;
 IF p_id IS NULL OR length(p_id) NOT BETWEEN 1 AND 64 THEN RAISE EXCEPTION 'Invalid customer' USING ERRCODE='22023'; END IF;
 v_token:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
 UPDATE tiffin_customers SET link_token_hash=encode(sha256(convert_to(v_token,'UTF8')),'hex'),
  link_rotated_at=clock_timestamp(),updated_at=clock_timestamp()
  WHERE organization_id=v_org AND outlet_id=p_outlet AND id=p_id AND status='active';
 IF NOT FOUND THEN RAISE EXCEPTION 'Customer not allowed' USING ERRCODE='22023'; END IF;
 PERFORM app_private.tiffin_audit(p_outlet,'tiffin.customer.link_issue','tiffin_customer',p_id,NULL,jsonb_build_object('id',p_id));
 RETURN jsonb_build_object('id',p_id,'token',v_token);
END $$;

CREATE FUNCTION app_private.tiffin_customer_link_revoke(p_outlet text,p_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_org text;
BEGIN
 IF NOT app_private.tiffin_can(p_outlet,'write') THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE='42501'; END IF;
 SELECT organization_id INTO v_org FROM restaurants WHERE id=p_outlet;
 IF p_id IS NULL OR length(p_id) NOT BETWEEN 1 AND 64 THEN RAISE EXCEPTION 'Invalid customer' USING ERRCODE='22023'; END IF;
 UPDATE tiffin_customers SET link_token_hash=NULL,updated_at=clock_timestamp()
  WHERE organization_id=v_org AND outlet_id=p_outlet AND id=p_id AND status<>'erased';
 IF NOT FOUND THEN RAISE EXCEPTION 'Customer not allowed' USING ERRCODE='22023'; END IF;
 PERFORM app_private.tiffin_audit(p_outlet,'tiffin.customer.link_revoke','tiffin_customer',p_id,NULL,jsonb_build_object('id',p_id));
 RETURN jsonb_build_object('id',p_id,'revoked',true);
END $$;

-- ── Ledger ─────────────────────────────────────────────────────────────────────────────────────────
-- {customerId, kind: top_up|adjustment|reversal, amountMinor (decimal string; negative only for adjustment),
--  reasonCode, reversesEntryId (reversal only), idempotencyKey}. A repeated key with the same payload returns
-- the original entry; with a different payload it conflicts (22023 'Ledger key reused').
CREATE FUNCTION app_private.tiffin_ledger_add(p_outlet text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_org text; v_cur text; v_cust text; v_kind text; v_amount bigint; v_reason text; v_rev text; v_key text;
 prior tiffin_ledger_entries%ROWTYPE; orig tiffin_ledger_entries%ROWTYPE; e tiffin_ledger_entries%ROWTYPE;
BEGIN
 IF NOT app_private.tiffin_can(p_outlet,'write') THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('tiffin:'||p_outlet,0));
 IF NOT app_private.tiffin_can(p_outlet,'write') THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE='42501'; END IF;
 SELECT organization_id,currency INTO v_org,v_cur FROM restaurants WHERE id=p_outlet;
 IF NOT app_private.tiffin_entitled(v_org) THEN RAISE EXCEPTION 'Subscriptions need the Ordering plan' USING ERRCODE='22023'; END IF;
 IF NOT app_private.tiffin_keys_ok(p,ARRAY['customerId','kind','amountMinor','reasonCode','reversesEntryId','idempotencyKey']) THEN
  RAISE EXCEPTION 'Invalid ledger entry' USING ERRCODE='22023'; END IF;
 v_cust:=app_private.tiffin_jid(p->'customerId');
 v_key:=app_private.tiffin_jlabel(p->'idempotencyKey',128);
 v_kind:=CASE WHEN jsonb_typeof(p->'kind')='string' AND p->>'kind' IN ('top_up','adjustment','reversal') THEN p->>'kind' END;
 v_reason:=CASE WHEN jsonb_typeof(p->'reasonCode')='string' AND p->>'reasonCode' IN
   ('cash','upi','bank','other_payment','correction','refund','goodwill','other') THEN p->>'reasonCode' END;
 IF v_cust IS NULL OR v_key IS NULL OR v_kind IS NULL OR v_reason IS NULL THEN
  RAISE EXCEPTION 'Invalid ledger entry' USING ERRCODE='22023'; END IF;
 IF v_kind='top_up' AND v_reason NOT IN ('cash','upi','bank','other_payment') THEN
  RAISE EXCEPTION 'Invalid ledger entry' USING ERRCODE='22023'; END IF;
 IF v_kind<>'top_up' AND v_reason IN ('cash','upi','bank','other_payment') THEN
  RAISE EXCEPTION 'Invalid ledger entry' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM tiffin_customers WHERE organization_id=v_org AND outlet_id=p_outlet AND id=v_cust AND status<>'erased' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Customer not allowed' USING ERRCODE='22023'; END IF;
 IF v_kind='reversal' THEN
  v_rev:=app_private.tiffin_jid(p->'reversesEntryId');
  IF v_rev IS NULL OR p ? 'amountMinor' THEN RAISE EXCEPTION 'Invalid ledger entry' USING ERRCODE='22023'; END IF;
  SELECT * INTO orig FROM tiffin_ledger_entries WHERE organization_id=v_org AND outlet_id=p_outlet AND id=v_rev AND customer_id=v_cust;
  IF NOT FOUND OR orig.kind='reversal' THEN RAISE EXCEPTION 'Ledger entry not allowed' USING ERRCODE='22023'; END IF;
  v_amount:=-orig.amount_minor;
 ELSE
  IF p ? 'reversesEntryId' OR jsonb_typeof(p->'amountMinor') IS DISTINCT FROM 'string'
   OR p->>'amountMinor' !~ (CASE v_kind WHEN 'top_up' THEN '^[1-9][0-9]{0,10}$' ELSE '^-?[1-9][0-9]{0,10}$' END)
  THEN RAISE EXCEPTION 'Invalid ledger entry' USING ERRCODE='22023'; END IF;
  v_amount:=(p->>'amountMinor')::bigint;
  IF abs(v_amount)>100000000000 THEN RAISE EXCEPTION 'Invalid ledger entry' USING ERRCODE='22023'; END IF;
 END IF;
 SELECT * INTO prior FROM tiffin_ledger_entries WHERE outlet_id=p_outlet AND idempotency_key=v_key;
 IF FOUND THEN
  IF prior.customer_id=v_cust AND prior.kind=v_kind AND prior.amount_minor=v_amount AND prior.reason_code=v_reason
   AND prior.reverses_entry_id IS NOT DISTINCT FROM v_rev THEN
   RETURN jsonb_build_object('id',prior.id,'kind',prior.kind,'amountMinor',prior.amount_minor::text,'isDuplicate',true);
  END IF;
  RAISE EXCEPTION 'Ledger key reused' USING ERRCODE='22023';
 END IF;
 IF v_kind='reversal' AND EXISTS(SELECT 1 FROM tiffin_ledger_entries x WHERE x.reverses_entry_id=v_rev) THEN
  RAISE EXCEPTION 'Entry already reversed' USING ERRCODE='22023'; END IF;
 INSERT INTO tiffin_ledger_entries(organization_id,outlet_id,customer_id,kind,amount_minor,currency,reverses_entry_id,
  reason_code,idempotency_key,actor_id)
 VALUES(v_org,p_outlet,v_cust,v_kind,v_amount,v_cur,v_rev,v_reason,v_key,NULLIF(current_setting('app.actor_id',true),''))
 RETURNING * INTO e;
 PERFORM app_private.tiffin_audit(p_outlet,'tiffin.ledger.add','tiffin_ledger_entry',e.id,NULL,
  jsonb_build_object('id',e.id,'kind',e.kind,'amountMinor',e.amount_minor::text,'customerId',e.customer_id));
 RETURN jsonb_build_object('id',e.id,'kind',e.kind,'amountMinor',e.amount_minor::text,'isDuplicate',false);
END $$;

CREATE FUNCTION app_private.tiffin_ledger_read(p_outlet text,p_customer text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_org text; v_cur text;
BEGIN
 IF NOT app_private.tiffin_can(p_outlet,'write') THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE='42501'; END IF;
 SELECT organization_id,currency INTO v_org,v_cur FROM restaurants WHERE id=p_outlet;
 IF p_customer IS NULL OR length(p_customer) NOT BETWEEN 1 AND 64
  OR NOT EXISTS(SELECT 1 FROM tiffin_customers c WHERE c.organization_id=v_org AND c.outlet_id=p_outlet AND c.id=p_customer)
  THEN RAISE EXCEPTION 'Customer not allowed' USING ERRCODE='22023'; END IF;
 RETURN jsonb_build_object('currency',v_cur,
  'balanceMinor',COALESCE((SELECT sum(l.amount_minor) FROM tiffin_ledger_entries l
    WHERE l.organization_id=v_org AND l.outlet_id=p_outlet AND l.customer_id=p_customer),0)::text,
  'entries',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',x.id,'kind',x.kind,'amountMinor',x.amount_minor::text,
    'reasonCode',x.reason_code,'reversesEntryId',x.reverses_entry_id,
    'reversed',EXISTS(SELECT 1 FROM tiffin_ledger_entries r WHERE r.reverses_entry_id=x.id),
    'createdAt',to_char(x.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')) ORDER BY x.created_at DESC,x.id DESC)
   FROM (SELECT * FROM tiffin_ledger_entries l WHERE l.organization_id=v_org AND l.outlet_id=p_outlet
     AND l.customer_id=p_customer ORDER BY l.created_at DESC,l.id DESC LIMIT 200) x),'[]'::jsonb));
END $$;

CREATE FUNCTION app_private.tiffin_dues_read(p_outlet text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_org text;
BEGIN
 IF NOT app_private.tiffin_can(p_outlet,'write') THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE='42501'; END IF;
 SELECT organization_id INTO v_org FROM restaurants WHERE id=p_outlet;
 RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('customerId',d.id,'name',d.name,'phone',d.phone,
   'balanceMinor',d.bal::text) ORDER BY d.bal,lower(d.name),d.id)
  FROM (SELECT c.id,c.name,c.phone,COALESCE(sum(l.amount_minor),0) bal FROM tiffin_customers c
    LEFT JOIN tiffin_ledger_entries l ON l.organization_id=c.organization_id AND l.outlet_id=c.outlet_id AND l.customer_id=c.id
    WHERE c.organization_id=v_org AND c.outlet_id=p_outlet AND c.status<>'erased'
    GROUP BY c.id,c.name,c.phone HAVING COALESCE(sum(l.amount_minor),0)<0 LIMIT 500) d),'[]'::jsonb);
END $$;

REVOKE ALL ON FUNCTION app_private.tiffin_entitled(text),app_private.tiffin_customer_save(text,jsonb),
 app_private.tiffin_customer_archive(text,text,boolean),app_private.tiffin_customer_erase(text,text),
 app_private.tiffin_customer_list(text),app_private.tiffin_customer_link_issue(text,text),
 app_private.tiffin_customer_link_revoke(text,text),app_private.tiffin_ledger_add(text,jsonb),
 app_private.tiffin_ledger_read(text,text),app_private.tiffin_dues_read(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.tiffin_customer_save(text,jsonb),app_private.tiffin_customer_archive(text,text,boolean),
 app_private.tiffin_customer_erase(text,text),app_private.tiffin_customer_list(text),
 app_private.tiffin_customer_link_issue(text,text),app_private.tiffin_customer_link_revoke(text,text),
 app_private.tiffin_ledger_add(text,jsonb),app_private.tiffin_ledger_read(text,text),
 app_private.tiffin_dues_read(text) TO menuminute_app;
