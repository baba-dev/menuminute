CREATE OR REPLACE FUNCTION app_private.food_research_reserve(
 p_id text,p_lease text,p_provider text,p_model text,p_amount bigint,p_cap bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
BEGIN
 IF p_id IS NULL OR p_lease IS NULL OR p_provider IS NULL
 OR p_provider NOT IN ('nvidia','cloudflare','brave') OR p_model IS NULL
 OR length(p_model) NOT BETWEEN 1 AND 200 OR p_amount IS NULL OR p_cap IS NULL
 OR p_amount<1 OR p_cap<1 OR p_cap>1000000000 OR p_amount>p_cap
 THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('food_research_spend_v1',0));
 IF (SELECT coalesce(sum(reserved_microusd),0) FROM food_research_jobs
 WHERE started_at>clock_timestamp()-interval '24 hours')+p_amount>p_cap
 THEN RETURN false; END IF;
 UPDATE food_research_jobs SET reserved_microusd=p_amount,provider=p_provider,model=p_model
 WHERE id=p_id AND lease=p_lease AND status='running' AND reserved_microusd=0
 AND started_at>clock_timestamp()-interval '5 minutes';
 RETURN FOUND;
END $fn$;
REVOKE ALL ON FUNCTION app_private.food_research_reserve(text,text,text,text,bigint,bigint) FROM PUBLIC,menuminute_app;
GRANT EXECUTE ON FUNCTION app_private.food_research_reserve(text,text,text,text,bigint,bigint) TO menuminute_worker;

CREATE OR REPLACE FUNCTION app_private.food_research_list()
RETURNS TABLE(item jsonb) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
BEGIN
 IF NOT app_private.food_editorial_access('read')
 THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT jsonb_build_object('id',j.id,'title',j.input->>'title','status',j.status,
 'createdAt',j.created_at,'mode',coalesce(j.input->>'mode','draft'),'usage',j.usage) FROM food_research_jobs j ORDER BY j.created_at DESC LIMIT 50;
END $fn$;

