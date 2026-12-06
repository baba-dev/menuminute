CREATE FUNCTION app_private.food_editorial_metrics()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
BEGIN
 IF NOT app_private.is_super_admin(nullif(current_setting('app.actor_id',true),''))
 THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object(
  'drafts',(SELECT count(*) FROM food_entries WHERE status='draft'),
  'inReview',(SELECT count(*) FROM food_entries WHERE status='in_review'),
  'approved',(SELECT count(*) FROM food_entries WHERE status='approved'),
  'published',(SELECT count(*) FROM food_entries WHERE published_revision_id IS NOT NULL),
  'stale',(SELECT count(*) FROM food_entries e JOIN food_revisions r ON r.id=e.published_revision_id
    WHERE r.reviewed_at<clock_timestamp()-interval '365 days'),
  'researchCompleted',(SELECT count(*) FROM food_research_jobs WHERE status='completed'),
  'researchFailed',(SELECT count(*) FROM food_research_jobs WHERE status='failed'),
  'researchPending',(SELECT count(*) FROM food_research_jobs WHERE status IN ('queued','running'))
 );
END $fn$;
REVOKE ALL ON FUNCTION app_private.food_editorial_metrics() FROM PUBLIC,menuminute_worker;
GRANT EXECUTE ON FUNCTION app_private.food_editorial_metrics() TO menuminute_app;
