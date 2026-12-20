-- P3: isolated research queue. No article write privileges for the worker.
CREATE TABLE food_research_jobs (
 id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
 actor_id text NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 request_key text NOT NULL,
 input jsonb NOT NULL CHECK(jsonb_typeof(input)='object' AND length(input::text)<=14000),
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','completed','failed')),
 lease text,
 started_at timestamptz,
 result jsonb CHECK(result IS NULL OR (jsonb_typeof(result)='object' AND length(result::text)<=28000)),
 usage jsonb,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(actor_id,request_key)
);
ALTER TABLE food_research_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE food_research_jobs FORCE ROW LEVEL SECURITY;
REVOKE ALL ON food_research_jobs FROM PUBLIC,menuminute_app,menuminute_worker;
DO $owner$ BEGIN
 EXECUTE format('CREATE POLICY food_research_owner ON food_research_jobs FOR ALL TO %I USING(true) WITH CHECK(true)',current_user);
END $owner$;
CREATE INDEX food_research_pending_idx ON food_research_jobs(created_at,id) WHERE status='queued';

CREATE FUNCTION app_private.food_research_enqueue(p_input jsonb,p_key text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
DECLARE actor text:=nullif(current_setting('app.actor_id',true),'');
 old food_research_jobs%ROWTYPE;
 job_id text;
BEGIN
 IF NOT app_private.is_super_admin(actor) OR p_input IS NULL
 OR jsonb_typeof(p_input)<>'object' OR length(p_input::text)>14000
 OR p_key IS NULL OR p_key !~ '^[0-9a-f-]{36}$'
 THEN RAISE EXCEPTION 'Invalid research request' USING ERRCODE='42501'; END IF;
 -- Serialize the platform-wide daily provider-call budget.
 PERFORM pg_advisory_xact_lock(hashtextextended('food_research_budget_v1',0));
 SELECT * INTO old FROM food_research_jobs WHERE actor_id=actor AND request_key=p_key;
 IF FOUND THEN
   IF old.input<>p_input THEN RAISE EXCEPTION 'Request key conflict' USING ERRCODE='23505'; END IF;
   RETURN old.id;
 END IF;
 IF (SELECT count(*) FROM food_research_jobs WHERE created_at>clock_timestamp()-interval '24 hours')>=10
 OR (SELECT count(*) FROM food_research_jobs WHERE status IN ('queued','running'))>=5
 THEN RAISE EXCEPTION 'Research budget exhausted' USING ERRCODE='22023'; END IF;
 IF NOT app_private.require_step_up() THEN RAISE EXCEPTION 'Step-up required' USING ERRCODE='42501'; END IF;
 INSERT INTO food_research_jobs(actor_id,request_key,input) VALUES(actor,p_key,p_input) RETURNING id INTO job_id;
 INSERT INTO admin_audit_logs(id,actor_id,actor_email,action,target_type,target_id,details)
 VALUES(gen_random_uuid()::text,actor,(SELECT email FROM users WHERE id=actor),
 'food.research.enqueue','food_research',job_id,'{}'::jsonb);
 RETURN job_id;
END $fn$;
REVOKE ALL ON FUNCTION app_private.food_research_enqueue(jsonb,text) FROM PUBLIC,menuminute_worker;
GRANT EXECUTE ON FUNCTION app_private.food_research_enqueue(jsonb,text) TO menuminute_app;

CREATE FUNCTION app_private.food_research_list()
RETURNS TABLE(item jsonb) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
BEGIN
 IF NOT app_private.is_super_admin(nullif(current_setting('app.actor_id',true),''))
 THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT jsonb_build_object('id',j.id,'title',j.input->>'title','status',j.status,
 'createdAt',j.created_at,'usage',j.usage) FROM food_research_jobs j ORDER BY j.created_at DESC LIMIT 50;
END $fn$;
REVOKE ALL ON FUNCTION app_private.food_research_list() FROM PUBLIC,menuminute_worker;
GRANT EXECUTE ON FUNCTION app_private.food_research_list() TO menuminute_app;

CREATE FUNCTION app_private.food_research_result(p_id text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
BEGIN
 IF NOT app_private.is_super_admin(nullif(current_setting('app.actor_id',true),''))
 THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE='42501'; END IF;
 RETURN (SELECT result FROM food_research_jobs WHERE id=p_id AND status='completed');
END $fn$;
REVOKE ALL ON FUNCTION app_private.food_research_result(text) FROM PUBLIC,menuminute_worker;
GRANT EXECUTE ON FUNCTION app_private.food_research_result(text) TO menuminute_app;

CREATE FUNCTION app_private.food_research_claim()
RETURNS TABLE(id text,lease text,input jsonb) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
BEGIN
 -- Never retry an ambiguous billed call after a crash; an operator can enqueue a new request.
 UPDATE food_research_jobs SET status='failed',lease=NULL
 WHERE status='running' AND started_at<clock_timestamp()-interval '5 minutes';
 RETURN QUERY WITH next_job AS (
 SELECT j.id FROM food_research_jobs j WHERE j.status='queued'
 ORDER BY j.created_at,j.id LIMIT 1 FOR UPDATE SKIP LOCKED
 ) UPDATE food_research_jobs j SET status='running',lease=gen_random_uuid()::text,started_at=clock_timestamp()
 FROM next_job n WHERE j.id=n.id RETURNING j.id,j.lease,j.input;
END $fn$;
REVOKE ALL ON FUNCTION app_private.food_research_claim() FROM PUBLIC,menuminute_app;
GRANT EXECUTE ON FUNCTION app_private.food_research_claim() TO menuminute_worker;

CREATE FUNCTION app_private.food_research_finish(p_id text,p_lease text,p_result jsonb,p_usage jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
BEGIN
 IF p_result IS NOT NULL AND (jsonb_typeof(p_result)<>'object' OR length(p_result::text)>28000)
 THEN RAISE EXCEPTION 'Invalid research result' USING ERRCODE='22023'; END IF;
 IF p_usage IS NOT NULL AND length(p_usage::text)>2000 THEN RAISE EXCEPTION 'Invalid usage'; END IF;
 UPDATE food_research_jobs SET status=CASE WHEN p_result IS NULL THEN 'failed' ELSE 'completed' END,
 result=p_result,usage=p_usage,lease=NULL WHERE id=p_id AND lease=p_lease AND status='running';
 RETURN FOUND;
END $fn$;
REVOKE ALL ON FUNCTION app_private.food_research_finish(text,text,jsonb,jsonb) FROM PUBLIC,menuminute_app;
GRANT EXECUTE ON FUNCTION app_private.food_research_finish(text,text,jsonb,jsonb) TO menuminute_worker;
