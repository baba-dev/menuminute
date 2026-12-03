-- Native Android notifications use the same canonical outbox, isolated from VAPID.
-- No native registration is exposed until the application/worker rollout is enabled.
CREATE TABLE app_private.android_installations (
 id text PRIMARY KEY CHECK(id ~ '^[a-f0-9]{32}$'),
 user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 session_id text NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
 registration_token text NOT NULL UNIQUE CHECK(length(registration_token) BETWEEN 32 AND 4096),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE app_private.android_push_subscriptions (
 id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
 installation_id text NOT NULL REFERENCES app_private.android_installations(id) ON DELETE CASCADE,
 organization_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 outlet_id text NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
 new_orders boolean NOT NULL,
 kitchen_updates boolean NOT NULL,
 enabled boolean NOT NULL DEFAULT true,
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(installation_id,outlet_id)
);
CREATE INDEX android_push_outlet_idx ON app_private.android_push_subscriptions(outlet_id) WHERE enabled;
CREATE INDEX android_installations_session_idx ON app_private.android_installations(session_id);
CREATE TABLE app_private.android_push_deliveries (
 id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
 event_id text NOT NULL,
 subscription_id text NOT NULL REFERENCES app_private.android_push_subscriptions(id) ON DELETE CASCADE,
 outlet_id text NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('order.created','kitchen.changed')),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','gone','failed','expired')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 4),
 next_attempt_at timestamptz NOT NULL DEFAULT now(),
 lease_token text,
 lease_until timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 processed_at timestamptz,
 UNIQUE(event_id,subscription_id)
);
CREATE INDEX android_push_due ON app_private.android_push_deliveries(next_attempt_at,created_at) WHERE status='pending';
REVOKE ALL ON app_private.android_installations,app_private.android_push_subscriptions,app_private.android_push_deliveries
 FROM PUBLIC,menuminute_app,menuminute_worker,menuminute_billing;

CREATE FUNCTION app_private.android_push_subscribe(p_outlet text,p_install text,p_token text,p_new boolean,p_kitchen boolean)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE actor text:=nullif(current_setting('app.actor_id',true),'');
 sess text:=nullif(current_setting('app.session_id',true),''); org text; ident text;
 previous app_private.android_installations%ROWTYPE;
BEGIN
 IF actor IS NULL OR sess IS NULL OR p_outlet IS DISTINCT FROM current_setting('app.outlet_id',true)
 OR NOT app_private.can_outlet(p_outlet,'orders.read')
 OR p_install IS NULL OR p_install !~ '^[a-f0-9]{32}$'
 OR p_token IS NULL OR length(p_token) NOT BETWEEN 32 AND 4096 OR p_token !~ '^[A-Za-z0-9_:.~-]+$'
 OR p_new IS NULL OR p_kitchen IS NULL OR NOT (p_new OR p_kitchen)
 OR (p_kitchen AND NOT app_private.kitchen_access(p_outlet))
 OR NOT EXISTS(SELECT 1 FROM sessions WHERE id=sess AND user_id=actor AND expires_at>now())
 THEN RAISE EXCEPTION 'Native alert registration denied' USING ERRCODE='42501'; END IF;
 SELECT r.organization_id INTO org FROM restaurants r JOIN organizations o ON o.id=r.organization_id
 WHERE r.id=p_outlet AND r.is_active AND o.is_active;
 IF org IS NULL THEN RAISE EXCEPTION 'Outlet unavailable' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('android-install:'||p_install,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('android-limit:'||actor||':'||p_outlet,0));
 SELECT * INTO previous FROM app_private.android_installations WHERE id=p_install FOR UPDATE;
 IF FOUND AND (previous.user_id<>actor OR previous.session_id<>sess) THEN
   -- Account switching must prove possession of the existing registration token.
   IF previous.registration_token<>p_token THEN
     RAISE EXCEPTION 'Installation already registered' USING ERRCODE='42501'; END IF;
   DELETE FROM app_private.android_installations WHERE id=p_install;
 ELSIF FOUND AND previous.registration_token<>p_token THEN
   -- Invalidate old leases before replacing the provider address.
   DELETE FROM app_private.android_push_deliveries d USING app_private.android_push_subscriptions s
   WHERE d.subscription_id=s.id AND s.installation_id=p_install;
 END IF;
 IF (SELECT count(*) FROM app_private.android_push_subscriptions s
 JOIN app_private.android_installations i ON i.id=s.installation_id
 WHERE i.user_id=actor AND s.outlet_id=p_outlet AND s.installation_id<>p_install)>=5
 THEN RAISE EXCEPTION 'Device subscription limit reached' USING ERRCODE='22023'; END IF;
 INSERT INTO app_private.android_installations(id,user_id,session_id,registration_token)
 VALUES(p_install,actor,sess,p_token)
 ON CONFLICT(id) DO UPDATE SET registration_token=excluded.registration_token,updated_at=now();
 INSERT INTO app_private.android_push_subscriptions(installation_id,organization_id,outlet_id,new_orders,kitchen_updates)
 VALUES(p_install,org,p_outlet,p_new,p_kitchen)
 ON CONFLICT(installation_id,outlet_id) DO UPDATE SET new_orders=excluded.new_orders,
 kitchen_updates=excluded.kitchen_updates,enabled=true,updated_at=now() RETURNING id INTO ident;
 RETURN ident;
END $$;
REVOKE ALL ON FUNCTION app_private.android_push_subscribe(text,text,text,boolean,boolean) FROM PUBLIC,menuminute_worker,menuminute_billing;
GRANT EXECUTE ON FUNCTION app_private.android_push_subscribe(text,text,text,boolean,boolean) TO menuminute_app;

CREATE FUNCTION app_private.android_push_unregister(p_install text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 DELETE FROM app_private.android_installations WHERE id=p_install
 AND user_id=nullif(current_setting('app.actor_id',true),'')
 AND session_id=nullif(current_setting('app.session_id',true),'');
END $$;
REVOKE ALL ON FUNCTION app_private.android_push_unregister(text) FROM PUBLIC,menuminute_worker,menuminute_billing;
GRANT EXECUTE ON FUNCTION app_private.android_push_unregister(text) TO menuminute_app;

CREATE FUNCTION app_private.android_push_from_outbox()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.outlet_id IS NULL OR NEW.type NOT IN ('order.created','kitchen.changed')
 OR (NEW.type='kitchen.changed' AND COALESCE(NEW.payload->>'kind','') NOT IN ('work.created','work.changed'))
 THEN RETURN NEW; END IF;
 INSERT INTO app_private.android_push_deliveries(event_id,subscription_id,outlet_id,kind)
 SELECT NEW.id,s.id,NEW.outlet_id,NEW.type
 FROM app_private.android_push_subscriptions s
 WHERE s.outlet_id=NEW.outlet_id AND s.organization_id=NEW.organization_id AND s.enabled
 AND ((NEW.type='order.created' AND s.new_orders) OR (NEW.type='kitchen.changed' AND s.kitchen_updates))
 ORDER BY s.id LIMIT 100 ON CONFLICT(event_id,subscription_id) DO NOTHING;
 RETURN NEW;
EXCEPTION WHEN OTHERS THEN
 RAISE LOG 'Android optional notification capture skipped; canonical event preserved';
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_private.android_push_from_outbox() FROM PUBLIC;
CREATE TRIGGER android_push_order_event AFTER INSERT ON outbox_events
 FOR EACH ROW EXECUTE FUNCTION app_private.android_push_from_outbox();

CREATE FUNCTION app_private.android_push_claim(p_outlets text[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE chosen record; lease text:=gen_random_uuid()::text;
BEGIN
 IF p_outlets IS NULL OR cardinality(p_outlets) NOT BETWEEN 1 AND 50 THEN
 RAISE EXCEPTION 'Invalid push rollout' USING ERRCODE='22023'; END IF;
 UPDATE app_private.android_push_deliveries SET status='expired',processed_at=now(),lease_token=null,lease_until=null
 WHERE status='pending' AND created_at<now()-interval '10 minutes';
 SELECT d.id,i.registration_token,i.id AS installation_id,d.kind INTO chosen
 FROM app_private.android_push_deliveries d
 JOIN app_private.android_push_subscriptions s ON s.id=d.subscription_id AND s.enabled AND s.outlet_id=d.outlet_id
 JOIN app_private.android_installations i ON i.id=s.installation_id
 JOIN sessions a ON a.id=i.session_id AND a.user_id=i.user_id AND a.expires_at>now()
 JOIN restaurants r ON r.id=s.outlet_id AND r.organization_id=s.organization_id AND r.is_active
 JOIN organizations o ON o.id=s.organization_id AND o.is_active
 JOIN organization_members m ON m.organization_id=o.id AND m.user_id=i.user_id AND m.is_active
 LEFT JOIN outlet_grants g ON g.organization_id=o.id AND g.member_id=m.id AND g.outlet_id=r.id
 WHERE d.status='pending' AND d.attempts<4 AND d.next_attempt_at<=now()
 AND (d.lease_until IS NULL OR d.lease_until<now())
 AND d.created_at>now()-interval '10 minutes'
 AND (p_outlets=ARRAY['*']::text[] OR d.outlet_id=ANY(p_outlets))
 AND (m.role IN ('owner','admin') OR g.roles && ARRAY['manager','service','kitchen']::text[])
 AND ((d.kind='order.created' AND s.new_orders) OR (d.kind='kitchen.changed' AND s.kitchen_updates))
 -- Kitchen operators only receive activity from a station they CURRENTLY staff.
 -- Owners/admins and explicitly granted outlet managers can receive all.
 AND (
   d.kind <> 'kitchen.changed'
   OR m.role IN ('owner','admin')
   OR g.roles && ARRAY['manager']::text[]
   OR EXISTS(
     SELECT 1 FROM outbox_events oe
     JOIN kitchen_events ke ON ke.outlet_id=d.outlet_id
       AND ke.seq=(oe.payload->>'seq')::bigint
     JOIN kitchen_work kw ON kw.id=ke.work_id AND kw.outlet_id=d.outlet_id
     JOIN kitchen_station_members sm ON sm.outlet_id=d.outlet_id
       AND sm.station_id=kw.station_id AND sm.member_id=m.id
     WHERE oe.id=d.event_id
   )
 )
 ORDER BY d.next_attempt_at,d.id FOR UPDATE OF d SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE app_private.android_push_deliveries SET attempts=attempts+1,lease_token=lease,
 lease_until=now()+interval '30 seconds' WHERE id=chosen.id;
 RETURN jsonb_build_object('id',chosen.id,'registrationToken',chosen.registration_token,'installationId',chosen.installation_id,'lease',lease,'kind',chosen.kind);
END $$;
REVOKE ALL ON FUNCTION app_private.android_push_claim(text[]) FROM PUBLIC,menuminute_app,menuminute_billing;
GRANT EXECUTE ON FUNCTION app_private.android_push_claim(text[]) TO menuminute_worker;

CREATE FUNCTION app_private.android_push_finish(p_id text,p_lease text,p_result text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE sub text; install text;
BEGIN
 IF p_result NOT IN ('accepted','gone','retry','failed') THEN
 RAISE EXCEPTION 'Invalid delivery result' USING ERRCODE='22023'; END IF;
 -- Match registration's lock order: installation first, then delivery. Rotation or
 -- logout may delete an old lease while an HTTP request is in flight.
 SELECT i.id INTO install FROM app_private.android_push_deliveries d
 JOIN app_private.android_push_subscriptions s ON s.id=d.subscription_id
 JOIN app_private.android_installations i ON i.id=s.installation_id
 WHERE d.id=p_id AND d.lease_token=p_lease AND d.status='pending' FOR UPDATE OF i;
 IF NOT FOUND THEN RETURN; END IF;
 UPDATE app_private.android_push_deliveries SET status=CASE WHEN p_result='retry' AND attempts<4 THEN 'pending'
 WHEN p_result='retry' THEN 'failed' ELSE p_result END,
 next_attempt_at=now()+make_interval(secs=>LEAST(120,power(2,attempts)::integer*10)),
 lease_token=null,lease_until=null,processed_at=CASE WHEN p_result='retry' AND attempts<4 THEN NULL ELSE now() END
 WHERE id=p_id AND lease_token=p_lease AND status='pending' RETURNING subscription_id INTO sub;
 IF p_result='gone' AND sub IS NOT NULL THEN
 DELETE FROM app_private.android_installations WHERE id=install;
 END IF;
END $$;
REVOKE ALL ON FUNCTION app_private.android_push_finish(text,text,text) FROM PUBLIC,menuminute_app,menuminute_billing;
GRANT EXECUTE ON FUNCTION app_private.android_push_finish(text,text,text) TO menuminute_worker;

CREATE FUNCTION app_private.android_push_prune()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 DELETE FROM app_private.android_push_deliveries WHERE created_at<now()-interval '3 days';
 DELETE FROM app_private.android_installations i WHERE updated_at<now()-interval '90 days'
 OR NOT EXISTS(SELECT 1 FROM sessions s WHERE s.id=i.session_id AND s.user_id=i.user_id AND s.expires_at>now());
END $$;
REVOKE ALL ON FUNCTION app_private.android_push_prune() FROM PUBLIC,menuminute_app,menuminute_billing;
GRANT EXECUTE ON FUNCTION app_private.android_push_prune() TO menuminute_worker;

-- Owner/session-scoped preference inspection; never returns the provider token.
CREATE FUNCTION app_private.android_push_status(p_outlet text,p_install text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF p_outlet IS DISTINCT FROM current_setting('app.outlet_id',true)
 OR NOT app_private.can_outlet(p_outlet,'orders.read') THEN
 RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 RETURN COALESCE((SELECT jsonb_build_object('newOrders',s.new_orders,
 'kitchenUpdates',s.kitchen_updates,'updatedAt',s.updated_at)
 FROM app_private.android_push_subscriptions s
 JOIN app_private.android_installations i ON i.id=s.installation_id
 WHERE s.outlet_id=p_outlet AND s.enabled AND i.id=p_install
 AND i.user_id=nullif(current_setting('app.actor_id',true),'')
 AND i.session_id=nullif(current_setting('app.session_id',true),'')
 ),'null'::jsonb);
END $$;
REVOKE ALL ON FUNCTION app_private.android_push_status(text,text) FROM PUBLIC,menuminute_worker,menuminute_billing;
GRANT EXECUTE ON FUNCTION app_private.android_push_status(text,text) TO menuminute_app;

CREATE FUNCTION app_private.android_push_unsubscribe(p_outlet text,p_install text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF p_outlet IS DISTINCT FROM current_setting('app.outlet_id',true)
 OR NOT app_private.can_outlet(p_outlet,'orders.read') THEN
 RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('android-install:'||p_install,0));
 PERFORM 1 FROM app_private.android_installations i WHERE i.id=p_install
 AND i.user_id=nullif(current_setting('app.actor_id',true),'')
 AND i.session_id=nullif(current_setting('app.session_id',true),'') FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 DELETE FROM app_private.android_push_subscriptions s USING app_private.android_installations i
 WHERE s.installation_id=i.id AND s.outlet_id=p_outlet AND i.id=p_install
 AND i.user_id=nullif(current_setting('app.actor_id',true),'')
 AND i.session_id=nullif(current_setting('app.session_id',true),'');
 IF EXISTS(SELECT 1 FROM app_private.android_push_subscriptions WHERE installation_id=p_install AND enabled)
 THEN RETURN true; END IF;
 DELETE FROM app_private.android_installations WHERE id=p_install;
 RETURN false;
END $$;
REVOKE ALL ON FUNCTION app_private.android_push_unsubscribe(text,text) FROM PUBLIC,menuminute_worker,menuminute_billing;
GRANT EXECUTE ON FUNCTION app_private.android_push_unsubscribe(text,text) TO menuminute_app;

-- A foreground token refresh may update every authorized subscription for this exact session.
CREATE FUNCTION app_private.android_push_rotate(p_install text,p_token text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE old_token text;
BEGIN
 IF p_install IS NULL OR p_install !~ '^[a-f0-9]{32}$'
 OR p_token IS NULL OR length(p_token) NOT BETWEEN 32 AND 4096 OR p_token !~ '^[A-Za-z0-9_:.~-]+$'
 THEN RAISE EXCEPTION 'Invalid native registration' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('android-install:'||p_install,0));
 SELECT i.registration_token INTO old_token FROM app_private.android_installations i
 JOIN sessions a ON a.id=i.session_id AND a.user_id=i.user_id AND a.expires_at>now()
 WHERE i.id=p_install AND i.user_id=nullif(current_setting('app.actor_id',true),'')
 AND i.session_id=nullif(current_setting('app.session_id',true),'') FOR UPDATE OF i;
 IF NOT FOUND THEN RETURN false; END IF;
 IF old_token<>p_token THEN
 DELETE FROM app_private.android_push_deliveries d USING app_private.android_push_subscriptions s
 WHERE d.subscription_id=s.id AND s.installation_id=p_install;
 END IF;
 UPDATE app_private.android_installations SET registration_token=p_token,updated_at=now() WHERE id=p_install;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION app_private.android_push_rotate(text,text) FROM PUBLIC,menuminute_worker,menuminute_billing;
GRANT EXECUTE ON FUNCTION app_private.android_push_rotate(text,text) TO menuminute_app;

-- Resolve a notification only for its original live session and current outlet/station rights.
-- An opaque delivery ID is not a capability grant and cannot select an arbitrary URL.
CREATE FUNCTION app_private.android_push_destination(p_delivery text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('outletId',d.outlet_id,'kind',d.kind)
 FROM app_private.android_push_deliveries d
 JOIN app_private.android_push_subscriptions s ON s.id=d.subscription_id AND s.enabled AND s.outlet_id=d.outlet_id
 JOIN app_private.android_installations i ON i.id=s.installation_id
 JOIN sessions a ON a.id=i.session_id AND a.user_id=i.user_id AND a.expires_at>now()
 JOIN restaurants r ON r.id=s.outlet_id AND r.organization_id=s.organization_id AND r.is_active
 JOIN organizations o ON o.id=s.organization_id AND o.is_active
 JOIN organization_members m ON m.organization_id=o.id AND m.user_id=i.user_id AND m.is_active
 LEFT JOIN outlet_grants g ON g.organization_id=o.id AND g.member_id=m.id AND g.outlet_id=r.id
 WHERE d.id=p_delivery AND d.created_at>now()-interval '24 hours'
 AND d.status IN ('pending','accepted')
 AND i.user_id=nullif(current_setting('app.actor_id',true),'')
 AND i.session_id=nullif(current_setting('app.session_id',true),'')
 AND (m.role IN ('owner','admin') OR g.roles && ARRAY['manager','service','kitchen']::text[])
 AND ((d.kind='order.created' AND s.new_orders) OR (d.kind='kitchen.changed' AND s.kitchen_updates))
 AND (d.kind<>'kitchen.changed' OR m.role IN ('owner','admin') OR g.roles && ARRAY['manager']::text[]
 OR EXISTS(
   SELECT 1 FROM outbox_events oe
   JOIN kitchen_events ke ON ke.outlet_id=d.outlet_id AND ke.seq=(oe.payload->>'seq')::bigint
   JOIN kitchen_work kw ON kw.id=ke.work_id AND kw.outlet_id=d.outlet_id
   JOIN kitchen_station_members sm ON sm.outlet_id=d.outlet_id AND sm.station_id=kw.station_id AND sm.member_id=m.id
   WHERE oe.id=d.event_id
 ))
$$;
REVOKE ALL ON FUNCTION app_private.android_push_destination(text) FROM PUBLIC,menuminute_worker,menuminute_billing;
GRANT EXECUTE ON FUNCTION app_private.android_push_destination(text) TO menuminute_app;
