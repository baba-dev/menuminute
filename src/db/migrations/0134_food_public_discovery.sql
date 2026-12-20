-- Resolve published knowledge graph edges without loading an arbitrary first 100 entries.
CREATE FUNCTION app_private.food_public_related(p_kind text,p_slug text,p_limit integer)
RETURNS TABLE(entry jsonb) LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $fn$
 WITH origin AS (
   SELECT e.id,r.content FROM food_entries e JOIN food_revisions r
    ON r.entry_id=e.id AND r.id=e.published_revision_id
   WHERE e.kind=p_kind AND e.slug=p_slug AND e.published_at IS NOT NULL AND r.approved
 ), links AS (
   SELECT target.id,1 AS priority FROM origin o
   CROSS JOIN LATERAL jsonb_array_elements_text(coalesce(o.content->'relatedSlugs','[]'::jsonb)) item(slug)
   JOIN food_entries target ON target.slug=item.slug AND target.id<>o.id
   UNION ALL
   SELECT relation.entry_id,2 FROM origin o JOIN food_relations relation ON relation.related_entry_id=o.id
   UNION ALL
   SELECT relation.related_entry_id,1 FROM origin o JOIN food_relations relation ON relation.entry_id=o.id
 ), ranked AS (
   SELECT links.id,min(priority) AS priority FROM links GROUP BY links.id
 )
 SELECT app_private.food_public_payload(e,r)
 FROM ranked k JOIN food_entries e ON e.id=k.id
 JOIN food_revisions r ON r.entry_id=e.id AND r.id=e.published_revision_id
 WHERE e.published_at IS NOT NULL AND r.approved AND r.reviewed_by IS NOT NULL AND r.reviewed_at IS NOT NULL
 ORDER BY k.priority,e.slug,e.id
 LIMIT greatest(0,least(coalesce(p_limit,6),12));
$fn$;
REVOKE ALL ON FUNCTION app_private.food_public_related(text,text,integer) FROM PUBLIC,menuminute_worker;
GRANT EXECUTE ON FUNCTION app_private.food_public_related(text,text,integer) TO menuminute_app;
