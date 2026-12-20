-- Bounded, aggregate editorial analytics. No search terms, visitor identities, referrers or device data.
CREATE TABLE food_daily_events (
 day date NOT NULL,
 event text NOT NULL CHECK(event IN ('article_view','signup_click','new_account')),
 count bigint NOT NULL DEFAULT 0 CHECK(count>=0),
 PRIMARY KEY(day,event)
);
CREATE TABLE food_atlas_account_receipts (
 actor_hash text PRIMARY KEY CHECK(actor_hash ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
DO $owner$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['food_daily_events','food_atlas_account_receipts'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON %I FROM PUBLIC,menuminute_app,menuminute_worker',t);
  EXECUTE format('CREATE POLICY food_analytics_owner ON %I FOR ALL TO %I USING(true) WITH CHECK(true)',t,current_user);
 END LOOP;
END $owner$;
CREATE FUNCTION app_private.food_atlas_count(p_event text,p_kind text,p_slug text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
BEGIN
 IF p_event IS NULL OR p_event NOT IN ('article_view','signup_click') OR NOT EXISTS(
 SELECT 1 FROM food_entries e JOIN food_revisions r ON r.entry_id=e.id AND r.id=e.published_revision_id
 WHERE e.kind=p_kind AND e.slug=p_slug AND e.published_at IS NOT NULL AND r.approved AND r.reviewed_by IS NOT NULL AND r.reviewed_at IS NOT NULL)
 THEN RETURN false; END IF;
 INSERT INTO food_daily_events(day,event,count) VALUES((clock_timestamp() AT TIME ZONE 'UTC')::date,p_event,1)
 ON CONFLICT(day,event) DO UPDATE SET count=food_daily_events.count+1;
 RETURN true;
END $fn$;
REVOKE ALL ON FUNCTION app_private.food_atlas_count(text,text,text) FROM PUBLIC,menuminute_worker;
GRANT EXECUTE ON FUNCTION app_private.food_atlas_count(text,text,text) TO menuminute_app;

CREATE FUNCTION app_private.food_atlas_new_account()
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
DECLARE actor text:=nullif(current_setting('app.actor_id',true),'');
BEGIN
 IF NOT EXISTS(SELECT 1 FROM users u JOIN sessions s ON s.user_id=u.id
 WHERE u.id=actor AND s.id=nullif(current_setting('app.session_id',true),'') AND s.expires_at>clock_timestamp()
 AND u.created_at>=clock_timestamp()-interval '24 hours')
 THEN RETURN false; END IF;
 DELETE FROM food_atlas_account_receipts WHERE created_at<clock_timestamp()-interval '2 days';
 INSERT INTO food_atlas_account_receipts(actor_hash) VALUES(encode(sha256(convert_to(actor,'UTF8')),'hex'))
 ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO food_daily_events(day,event,count) VALUES((clock_timestamp() AT TIME ZONE 'UTC')::date,'new_account',1)
 ON CONFLICT(day,event) DO UPDATE SET count=food_daily_events.count+1;
 RETURN true;
END $fn$;
REVOKE ALL ON FUNCTION app_private.food_atlas_new_account() FROM PUBLIC,menuminute_worker;
GRANT EXECUTE ON FUNCTION app_private.food_atlas_new_account() TO menuminute_app;
CREATE FUNCTION app_private.food_atlas_analytics()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
BEGIN
 IF NOT app_private.is_super_admin(nullif(current_setting('app.actor_id',true),''))
 THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('views',coalesce(sum(count) FILTER(WHERE event='article_view'),0),
 'clicks',coalesce(sum(count) FILTER(WHERE event='signup_click'),0),
 'accounts',coalesce(sum(count) FILTER(WHERE event='new_account'),0))
 FROM food_daily_events WHERE day>=(clock_timestamp() AT TIME ZONE 'UTC')::date-27;
END $fn$;
REVOKE ALL ON FUNCTION app_private.food_atlas_analytics() FROM PUBLIC,menuminute_worker;
GRANT EXECUTE ON FUNCTION app_private.food_atlas_analytics() TO menuminute_app;

-- Retention runs regardless of whether optional collection is enabled.
CREATE FUNCTION app_private.food_atlas_prune()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
BEGIN
 DELETE FROM food_atlas_account_receipts WHERE created_at<clock_timestamp()-interval '2 days';
 DELETE FROM food_daily_events WHERE day<(clock_timestamp() AT TIME ZONE 'UTC')::date-365;
END $fn$;
REVOKE ALL ON FUNCTION app_private.food_atlas_prune() FROM PUBLIC,menuminute_app;
GRANT EXECUTE ON FUNCTION app_private.food_atlas_prune() TO menuminute_worker;
