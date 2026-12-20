-- Public exact-title/alias matching, only for independently published dish entries.
CREATE FUNCTION app_private.food_public_menu_matches(p_names text[])
RETURNS TABLE(name text,slug text) LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $fn$
 WITH requested AS (
   SELECT DISTINCT lower(btrim(value)) AS name FROM unnest(p_names[1:100]) AS input(value)
   WHERE length(value) BETWEEN 2 AND 100
 ), matched AS (
   SELECT DISTINCT q.name,e.id,e.slug FROM requested q
   JOIN food_entries e ON e.kind='dishes' AND e.published_at IS NOT NULL
   JOIN food_revisions r ON r.entry_id=e.id AND r.id=e.published_revision_id
   WHERE r.approved AND r.reviewed_at IS NOT NULL AND r.reviewed_by IS NOT NULL
   AND (lower(btrim(r.content->>'title'))=q.name OR EXISTS(
     SELECT 1 FROM food_aliases a WHERE a.entry_id=e.id AND a.normalized=q.name))
 )
 SELECT matched.name,min(matched.slug) FROM matched GROUP BY matched.name HAVING count(*)=1;
$fn$;
REVOKE ALL ON FUNCTION app_private.food_public_menu_matches(text[]) FROM PUBLIC,menuminute_worker;
GRANT EXECUTE ON FUNCTION app_private.food_public_menu_matches(text[]) TO menuminute_app;
