-- An explicitly approved, immutable revision may be published at a future instant.
ALTER TABLE food_editorial_events DROP CONSTRAINT food_editorial_events_action_check;
ALTER TABLE food_editorial_events ADD CONSTRAINT food_editorial_events_action_check CHECK(action IN ('create','save','submit','approve','publish','unpublish','restore','media.approve','import','schedule.create','schedule.cancel','schedule.invalidated','schedule.published'));
-- The worker receives no arbitrary article mutation capability.
CREATE TABLE food_publication_schedules (
 id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
 entry_id text NOT NULL REFERENCES food_entries(id) ON DELETE RESTRICT,
 revision_id text NOT NULL,
 entry_version integer NOT NULL,
 actor_id text NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 due_at timestamptz NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','published','cancelled','invalidated')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 finished_at timestamptz,
 FOREIGN KEY(entry_id,revision_id) REFERENCES food_revisions(entry_id,id)
);
CREATE UNIQUE INDEX food_schedule_pending_entry_idx ON food_publication_schedules(entry_id) WHERE status='pending';
CREATE INDEX food_schedule_due_idx ON food_publication_schedules(due_at,id) WHERE status='pending';
ALTER TABLE food_publication_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE food_publication_schedules FORCE ROW LEVEL SECURITY;
REVOKE ALL ON food_publication_schedules FROM PUBLIC,menuminute_app,menuminute_worker;
DO $owner$ BEGIN
 EXECUTE format('CREATE POLICY food_schedule_owner ON food_publication_schedules FOR ALL TO %I USING(true) WITH CHECK(true)',current_user);
END $owner$;

CREATE FUNCTION app_private.food_publication_schedule_set(p_entry text,p_version integer,p_due timestamptz,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
DECLARE actor text:=nullif(current_setting('app.actor_id',true),'');
 e food_entries%ROWTYPE;
 prior admin_command_receipts%ROWTYPE;
 payload jsonb:=jsonb_build_object('version',p_version,'due',p_due);
 result jsonb;
 schedule_id text;
BEGIN
 IF NOT app_private.food_editorial_access('publish') OR p_entry IS NULL OR p_version IS NULL
 OR p_key IS NULL OR p_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 THEN RAISE EXCEPTION 'Unauthorized scheduling' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(actor||':'||p_key,0));
 SELECT * INTO prior FROM admin_command_receipts WHERE actor_id=actor AND request_key=p_key;
 IF FOUND THEN
  IF prior.action<>'food.schedule' OR prior.target_id<>p_entry OR prior.payload<>payload
  THEN RAISE EXCEPTION 'Schedule request conflict' USING ERRCODE='23505'; END IF;
  RETURN prior.result;
 END IF;
 SELECT * INTO e FROM food_entries WHERE id=p_entry FOR UPDATE;
 IF NOT FOUND OR e.version<>p_version THEN RAISE EXCEPTION 'Revision changed' USING ERRCODE='40001'; END IF;
 IF p_due IS NOT NULL AND (p_due<=clock_timestamp() OR p_due>clock_timestamp()+interval '90 days'
 OR e.status<>'approved' OR e.approved_revision_id IS NULL
 OR NOT EXISTS(SELECT 1 FROM food_revisions r WHERE r.id=e.approved_revision_id AND r.entry_id=e.id
 AND r.approved AND r.reviewed_at IS NOT NULL AND r.reviewed_by IS NOT NULL AND r.author_id<>r.reviewed_by))
 THEN RAISE EXCEPTION 'An approved revision and future date within 90 days are required' USING ERRCODE='22023'; END IF;
 IF NOT app_private.require_step_up() THEN RAISE EXCEPTION 'Step-up required' USING ERRCODE='42501'; END IF;
 UPDATE food_publication_schedules SET status='cancelled',finished_at=clock_timestamp()
 WHERE entry_id=e.id AND status='pending';
 IF p_due IS NOT NULL THEN
  INSERT INTO food_publication_schedules(entry_id,revision_id,entry_version,actor_id,due_at)
  VALUES(e.id,e.approved_revision_id,e.version,actor,p_due) RETURNING id INTO schedule_id;
 END IF;
 INSERT INTO food_editorial_events(entry_id,revision_id,action,actor_id,details)
 VALUES(e.id,e.approved_revision_id,CASE WHEN p_due IS NULL THEN 'schedule.cancel' ELSE 'schedule.create' END,actor,payload);
 result:=jsonb_build_object('id',schedule_id,'dueAt',p_due);
 INSERT INTO admin_command_receipts(actor_id,request_key,action,target_id,payload,result)
 VALUES(actor,p_key,'food.schedule',p_entry,payload,result);
 RETURN result;
END $fn$;
REVOKE ALL ON FUNCTION app_private.food_publication_schedule_set(text,integer,timestamptz,text) FROM PUBLIC,menuminute_worker;
GRANT EXECUTE ON FUNCTION app_private.food_publication_schedule_set(text,integer,timestamptz,text) TO menuminute_app;

CREATE FUNCTION app_private.food_publication_schedule_get(p_entry text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
BEGIN
 IF NOT app_private.food_editorial_access('read') THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE='42501'; END IF;
 RETURN (SELECT jsonb_build_object('id',s.id,'dueAt',s.due_at,'status',s.status,'version',s.entry_version)
 FROM food_publication_schedules s WHERE s.entry_id=p_entry ORDER BY s.created_at DESC,s.id DESC LIMIT 1);
END $fn$;
REVOKE ALL ON FUNCTION app_private.food_publication_schedule_get(text) FROM PUBLIC,menuminute_worker;
GRANT EXECUTE ON FUNCTION app_private.food_publication_schedule_get(text) TO menuminute_app;

CREATE FUNCTION app_private.food_publication_schedule_tick()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
DECLARE s food_publication_schedules%ROWTYPE;
 e food_entries%ROWTYPE;
 r food_revisions%ROWTYPE;
 actor text;
 candidate text;
BEGIN
 SELECT entry_id INTO candidate FROM food_publication_schedules
 WHERE status='pending' AND due_at<=clock_timestamp() ORDER BY due_at,id LIMIT 1;
 IF NOT FOUND THEN RETURN 0; END IF;
 -- All editorial mutations and schedule changes serialize on the same entry.
 SELECT * INTO e FROM food_entries WHERE id=candidate FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN 0; END IF;
 SELECT * INTO s FROM food_publication_schedules WHERE entry_id=e.id AND status='pending'
 AND due_at<=clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RETURN 0; END IF;
 actor:=s.actor_id;
 SELECT * INTO r FROM food_revisions WHERE entry_id=e.id AND id=s.revision_id;
 IF NOT FOUND OR e.version<>s.entry_version OR e.status<>'approved'
 OR e.approved_revision_id IS DISTINCT FROM s.revision_id
 OR NOT r.approved OR r.reviewed_at IS NULL OR r.reviewed_by IS NULL OR r.author_id=r.reviewed_by
 OR NOT EXISTS(SELECT 1 FROM users u WHERE u.id=actor AND u.email_verified AND u.two_factor_enabled
   AND (u.is_super_admin OR EXISTS(SELECT 1 FROM food_editorial_roles a WHERE a.user_id=u.id AND a.role IN ('publisher','administrator'))))
 OR (r.content->>'imagePath' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM food_media m
 WHERE m.entry_id=e.id AND m.path=r.content->>'imagePath' AND m.rights_approved AND m.verified_by IS NOT NULL))
 THEN
  UPDATE food_publication_schedules SET status='invalidated',finished_at=clock_timestamp() WHERE id=s.id;
  INSERT INTO food_editorial_events(entry_id,revision_id,action,actor_id,details)
  VALUES(e.id,s.revision_id,'schedule.invalidated',actor,jsonb_build_object('scheduleId',s.id));
  RETURN 1;
 END IF;
     UPDATE food_entries SET published_revision_id=r.id,published_at=clock_timestamp(),
       status='published',search_text=coalesce(r.content->>'title','')||' '||
         coalesce(r.content->>'description','')||' '||coalesce(r.content->>'slug','')||' '||
         coalesce((SELECT string_agg(value,' ') FROM jsonb_array_elements_text(r.content->'aliases')),''),
       updated_by=actor,updated_at=clock_timestamp() WHERE id=e.id;
     DELETE FROM food_aliases WHERE entry_id=e.id;
     INSERT INTO food_aliases(entry_id,alias,normalized)
     SELECT DISTINCT ON (lower(btrim(alias))) e.id,alias,lower(btrim(alias))
       FROM jsonb_array_elements_text(r.content->'aliases') x(alias)
       WHERE length(btrim(alias)) BETWEEN 2 AND 90
       ORDER BY lower(btrim(alias)),alias;
     DELETE FROM food_relations WHERE entry_id=e.id;
     INSERT INTO food_relations(entry_id,related_entry_id,relation)
       SELECT e.id,target.id,'related'
       FROM food_entries target
       JOIN jsonb_array_elements_text(r.content->'relatedSlugs') related(slug)
         ON target.slug=related.slug AND target.id<>e.id
       WHERE target.published_revision_id IS NOT NULL
       ON CONFLICT DO NOTHING;

 UPDATE food_publication_schedules SET status='published',finished_at=clock_timestamp() WHERE id=s.id;
 INSERT INTO food_editorial_events(entry_id,revision_id,action,actor_id,details)
 VALUES(e.id,r.id,'schedule.published',actor,jsonb_build_object('scheduleId',s.id));
 RETURN 1;
END $fn$;
REVOKE ALL ON FUNCTION app_private.food_publication_schedule_tick() FROM PUBLIC,menuminute_app;
GRANT EXECUTE ON FUNCTION app_private.food_publication_schedule_tick() TO menuminute_worker;

-- A new draft, manual publication or unpublication invalidates a pending schedule immediately.
CREATE FUNCTION app_private.food_publication_schedule_invalidate()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
BEGIN
 UPDATE food_publication_schedules SET status='invalidated',finished_at=clock_timestamp()
 WHERE entry_id=NEW.id AND status='pending'
 AND (entry_version<>NEW.version OR NEW.status<>'approved' OR revision_id IS DISTINCT FROM NEW.approved_revision_id);
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION app_private.food_publication_schedule_invalidate() FROM PUBLIC,menuminute_app,menuminute_worker;
CREATE TRIGGER food_schedule_invalidate AFTER UPDATE OF version,status,approved_revision_id ON food_entries
 FOR EACH ROW EXECUTE FUNCTION app_private.food_publication_schedule_invalidate();
