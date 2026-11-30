-- 0122: Tiffin & Home-Chef Hub phase 3 (Task 7) delivery-area commands. Adds three guarded SECURITY DEFINER
-- functions over the 0114 tiffin_areas table and changes no table, constraint, grant, RLS setting or existing
-- function (tiffin_book, tiffin_can and the 0116 helpers are only called).
-- * app_private.tiffin_area_list(p_outlet) -> [{id,name}] ordered by lower(name); needs tiffin_can 'read'.
-- * app_private.tiffin_area_save(p_outlet,p) with {id?,name}: add (no id) or rename (id); needs tiffin_can 'write'.
-- * app_private.tiffin_area_delete(p_outlet,p_id): removes one area; needs tiffin_can 'write'. Bookings keep
--   their address and lose only the area link (0119 FK ON DELETE SET NULL (delivery_area_id)), so they appear
--   under "No area" on the route list. There is no archive flag: an area is either offered or gone.
-- Every command calls tiffin_can first (42501 'Not allowed'), takes the same per-outlet advisory lock as the
-- other tiffin commands, re-checks, validates in SQL (name 1..60 trimmed, case-insensitive unique per outlet,
-- at most 50 areas; 22023 with a safe message), scopes every lookup by organization_id AND outlet_id, and
-- writes one audit_logs row in the same transaction. Missing and foreign ids fail identically ('Area not allowed').
-- Grants: executable by menuminute_app only (not PUBLIC, not menuminute_worker).
-- Rollback: DROP FUNCTION app_private.tiffin_area_delete(text,text), app_private.tiffin_area_save(text,jsonb),
-- app_private.tiffin_area_list(text). Rows written stay in tiffin_areas (rolled back per the 0114 header).

CREATE FUNCTION app_private.tiffin_area_list(p_outlet text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_org text;
BEGIN
 IF NOT app_private.tiffin_can(p_outlet,'read') THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE='42501'; END IF;
 SELECT organization_id INTO v_org FROM restaurants WHERE id=p_outlet;
 RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',a.id,'name',a.name) ORDER BY lower(a.name),a.id)
  FROM tiffin_areas a WHERE a.organization_id=v_org AND a.outlet_id=p_outlet),'[]'::jsonb);
END $$;

CREATE FUNCTION app_private.tiffin_area_save(p_outlet text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_org text; v_id text; v_name text; a tiffin_areas%ROWTYPE; v_before jsonb; v_after jsonb;
BEGIN
 IF NOT app_private.tiffin_can(p_outlet,'write') THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('tiffin:'||p_outlet,0));
 IF NOT app_private.tiffin_can(p_outlet,'write') THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE='42501'; END IF;
 SELECT organization_id INTO v_org FROM restaurants WHERE id=p_outlet;
 IF NOT app_private.tiffin_keys_ok(p,ARRAY['id','name']) THEN RAISE EXCEPTION 'Invalid area' USING ERRCODE='22023'; END IF;
 v_name:=app_private.tiffin_jlabel(p->'name',60);
 IF v_name IS NULL THEN RAISE EXCEPTION 'Invalid area' USING ERRCODE='22023'; END IF;
 IF p ? 'id' THEN
  v_id:=app_private.tiffin_jid(p->'id');
  IF v_id IS NULL THEN RAISE EXCEPTION 'Invalid area' USING ERRCODE='22023'; END IF;
  SELECT * INTO a FROM tiffin_areas WHERE organization_id=v_org AND outlet_id=p_outlet AND id=v_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Area not allowed' USING ERRCODE='22023'; END IF;
  IF EXISTS(SELECT 1 FROM tiffin_areas x WHERE x.organization_id=v_org AND x.outlet_id=p_outlet
   AND lower(x.name)=lower(v_name) AND x.id<>v_id) THEN RAISE EXCEPTION 'Area already exists' USING ERRCODE='22023'; END IF;
  v_before:=jsonb_build_object('id',a.id,'name',a.name);
  UPDATE tiffin_areas SET name=v_name,updated_at=clock_timestamp()
   WHERE organization_id=v_org AND outlet_id=p_outlet AND id=v_id RETURNING * INTO a;
 ELSE
  IF EXISTS(SELECT 1 FROM tiffin_areas x WHERE x.organization_id=v_org AND x.outlet_id=p_outlet
   AND lower(x.name)=lower(v_name)) THEN RAISE EXCEPTION 'Area already exists' USING ERRCODE='22023'; END IF;
  IF (SELECT count(*) FROM tiffin_areas x WHERE x.organization_id=v_org AND x.outlet_id=p_outlet)>=50
   THEN RAISE EXCEPTION 'Area limit reached' USING ERRCODE='22023'; END IF;
  INSERT INTO tiffin_areas(organization_id,outlet_id,name) VALUES(v_org,p_outlet,v_name) RETURNING * INTO a;
 END IF;
 v_after:=jsonb_build_object('id',a.id,'name',a.name);
 PERFORM app_private.tiffin_audit(p_outlet,'tiffin.area.save','tiffin_area',a.id,v_before,v_after);
 RETURN v_after;
END $$;

CREATE FUNCTION app_private.tiffin_area_delete(p_outlet text,p_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_org text; a tiffin_areas%ROWTYPE; v_before jsonb;
BEGIN
 IF NOT app_private.tiffin_can(p_outlet,'write') THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('tiffin:'||p_outlet,0));
 IF NOT app_private.tiffin_can(p_outlet,'write') THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE='42501'; END IF;
 SELECT organization_id INTO v_org FROM restaurants WHERE id=p_outlet;
 IF p_id IS NULL OR length(p_id) NOT BETWEEN 1 AND 64 THEN RAISE EXCEPTION 'Invalid area' USING ERRCODE='22023'; END IF;
 SELECT * INTO a FROM tiffin_areas WHERE organization_id=v_org AND outlet_id=p_outlet AND id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Area not allowed' USING ERRCODE='22023'; END IF;
 v_before:=jsonb_build_object('id',a.id,'name',a.name);
 DELETE FROM tiffin_areas WHERE organization_id=v_org AND outlet_id=p_outlet AND id=p_id;
 PERFORM app_private.tiffin_audit(p_outlet,'tiffin.area.delete','tiffin_area',p_id,v_before,NULL);
 RETURN jsonb_build_object('id',p_id,'deleted',true);
END $$;

REVOKE ALL ON FUNCTION app_private.tiffin_area_list(text),app_private.tiffin_area_save(text,jsonb),
 app_private.tiffin_area_delete(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.tiffin_area_list(text),app_private.tiffin_area_save(text,jsonb),
 app_private.tiffin_area_delete(text,text) TO menuminute_app;
