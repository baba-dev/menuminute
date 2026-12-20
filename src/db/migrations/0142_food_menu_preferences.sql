-- Outlet-scoped preference, independent of checkout, menu documents and article content.
CREATE TABLE food_menu_preferences (
 outlet_id text PRIMARY KEY REFERENCES restaurants(id) ON DELETE CASCADE,
 enabled boolean NOT NULL DEFAULT false,
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 updated_by text REFERENCES users(id) ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE food_menu_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE food_menu_preferences FORCE ROW LEVEL SECURITY;
REVOKE ALL ON food_menu_preferences FROM PUBLIC,menuminute_app,menuminute_worker;
DO $owner$ BEGIN
 EXECUTE format('CREATE POLICY food_menu_preference_owner ON food_menu_preferences FOR ALL TO %I USING(true) WITH CHECK(true)',current_user);
END $owner$;
CREATE FUNCTION app_private.food_menu_preference_get(p_outlet text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
BEGIN
 IF NOT app_private.can_outlet(p_outlet,'outlet.manage') OR EXISTS(SELECT 1 FROM restaurants WHERE id=p_outlet AND is_demo_data)
 THEN RAISE EXCEPTION 'Outlet unavailable' USING ERRCODE='42501'; END IF;
 RETURN coalesce((SELECT jsonb_build_object('enabled',p.enabled,'version',p.version) FROM food_menu_preferences p WHERE p.outlet_id=p_outlet),
 '{"enabled":false,"version":0}'::jsonb);
END $fn$;
REVOKE ALL ON FUNCTION app_private.food_menu_preference_get(text) FROM PUBLIC,menuminute_worker;
GRANT EXECUTE ON FUNCTION app_private.food_menu_preference_get(text) TO menuminute_app;

CREATE FUNCTION app_private.food_menu_preference_set(p_outlet text,p_version integer,p_enabled boolean)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
DECLARE actor text:=nullif(current_setting('app.actor_id',true),'');
 current_version integer;
BEGIN
 IF actor IS NULL OR p_enabled IS NULL OR p_version IS NULL OR p_version<0
 OR NOT app_private.can_outlet(p_outlet,'outlet.manage')
 THEN RAISE EXCEPTION 'Outlet unavailable' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM restaurants WHERE id=p_outlet AND is_active AND NOT is_demo_data FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Outlet unavailable' USING ERRCODE='42501'; END IF;
 SELECT version INTO current_version FROM food_menu_preferences WHERE outlet_id=p_outlet;
 IF coalesce(current_version,0)<>p_version THEN RAISE EXCEPTION 'Preference changed' USING ERRCODE='40001'; END IF;
 INSERT INTO food_menu_preferences(outlet_id,enabled,version,updated_by)
 VALUES(p_outlet,p_enabled,p_version+1,actor)
 ON CONFLICT(outlet_id) DO UPDATE SET enabled=excluded.enabled,version=excluded.version,updated_by=actor,updated_at=clock_timestamp();
 INSERT INTO audit_logs(id,user_id,restaurant_id,action,resource_type,resource_id)
 VALUES(gen_random_uuid()::text,actor,p_outlet,'settings.atlas.update','outlet',p_outlet);
 RETURN p_version+1;
END $fn$;
REVOKE ALL ON FUNCTION app_private.food_menu_preference_set(text,integer,boolean) FROM PUBLIC,menuminute_worker;
GRANT EXECUTE ON FUNCTION app_private.food_menu_preference_set(text,integer,boolean) TO menuminute_app;

CREATE FUNCTION app_private.food_menu_preference_public(p_outlet text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
 SELECT p.enabled FROM food_menu_preferences p JOIN restaurants r ON r.id=p.outlet_id
 JOIN organizations o ON o.id=r.organization_id
 WHERE p.outlet_id=p_outlet AND r.is_active AND NOT r.is_demo_data AND o.is_active;
$fn$;
REVOKE ALL ON FUNCTION app_private.food_menu_preference_public(text) FROM PUBLIC,menuminute_worker;
GRANT EXECUTE ON FUNCTION app_private.food_menu_preference_public(text) TO menuminute_app;
