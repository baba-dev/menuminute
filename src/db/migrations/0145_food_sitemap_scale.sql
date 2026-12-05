-- Deterministic bounded public sitemap slices.
CREATE FUNCTION app_private.food_public_sitemap_count()
RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
 SELECT count(*) FROM food_entries e JOIN food_revisions r ON r.entry_id=e.id AND r.id=e.published_revision_id
 WHERE e.published_at IS NOT NULL AND r.approved AND r.reviewed_by IS NOT NULL AND r.reviewed_at IS NOT NULL;
$fn$;
REVOKE ALL ON FUNCTION app_private.food_public_sitemap_count() FROM PUBLIC,menuminute_worker;
GRANT EXECUTE ON FUNCTION app_private.food_public_sitemap_count() TO menuminute_app;
CREATE FUNCTION app_private.food_public_sitemap_page(p_limit integer,p_offset bigint)
RETURNS TABLE(kind text,slug text,reviewed_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
 SELECT e.kind,e.slug,r.reviewed_at FROM food_entries e
 JOIN food_revisions r ON r.entry_id=e.id AND r.id=e.published_revision_id
 WHERE e.published_at IS NOT NULL AND r.approved AND r.reviewed_by IS NOT NULL AND r.reviewed_at IS NOT NULL
 ORDER BY e.kind,e.slug
 LIMIT greatest(0,least(coalesce(p_limit,45000),45000))
 OFFSET greatest(0,least(coalesce(p_offset,0),2249955000));
$fn$;
REVOKE ALL ON FUNCTION app_private.food_public_sitemap_page(integer,bigint) FROM PUBLIC,menuminute_worker;
GRANT EXECUTE ON FUNCTION app_private.food_public_sitemap_page(integer,bigint) TO menuminute_app;
