-- Paragraph references and typed relations are optional for legacy immutable revisions.
-- New mapped evidence is validated at the database boundary, not just in the editor.
CREATE FUNCTION app_private.food_revision_evidence_validate()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $fn$
DECLARE section jsonb; refs jsonb; ref text; edge jsonb;
BEGIN
 IF NEW.content ? 'relatedEntries' THEN
  IF jsonb_typeof(NEW.content->'relatedEntries') IS DISTINCT FROM 'array'
  THEN RAISE EXCEPTION 'Invalid typed relations' USING ERRCODE='22023'; END IF;
  IF jsonb_array_length(NEW.content->'relatedEntries')>20 THEN RAISE EXCEPTION 'Too many related topics' USING ERRCODE='22023'; END IF;
  FOR edge IN SELECT value FROM jsonb_array_elements(NEW.content->'relatedEntries') LOOP
   IF jsonb_typeof(edge) IS DISTINCT FROM 'object'
   OR coalesce(edge->>'kind','') NOT IN ('dishes','ingredients','cuisines','terms','compare')
   OR coalesce(edge->>'relation','') NOT IN ('related','ingredient','cuisine','comparison')
   OR coalesce(edge->>'slug','') !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
   OR length(edge->>'slug')>90
   OR (edge->>'kind'=NEW.content->>'kind' AND edge->>'slug'=NEW.content->>'slug')
   THEN RAISE EXCEPTION 'Invalid typed relation' USING ERRCODE='22023'; END IF;
  END LOOP;
 END IF;
 FOR section IN SELECT value FROM jsonb_array_elements(NEW.content->'sections') LOOP
  IF section ? 'citations' THEN
   IF jsonb_typeof(section->'citations') IS DISTINCT FROM 'array' OR jsonb_typeof(section->'body') IS DISTINCT FROM 'array'
   THEN RAISE EXCEPTION 'Invalid paragraph evidence' USING ERRCODE='22023'; END IF;
   IF jsonb_array_length(section->'citations')<>jsonb_array_length(section->'body')
   THEN RAISE EXCEPTION 'Evidence must map to paragraphs' USING ERRCODE='22023'; END IF;
   FOR refs IN SELECT value FROM jsonb_array_elements(section->'citations') LOOP
    IF jsonb_typeof(refs) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid evidence list' USING ERRCODE='22023'; END IF;
    IF jsonb_array_length(refs)>5 THEN RAISE EXCEPTION 'Too many paragraph references' USING ERRCODE='22023'; END IF;
    FOR ref IN SELECT value FROM jsonb_array_elements_text(refs) LOOP
     IF ref IS NULL OR NOT coalesce((NEW.content->'sourceUrls') ? ref,false)
     THEN RAISE EXCEPTION 'Reference not in revision sources' USING ERRCODE='22023'; END IF;
    END LOOP;
   END LOOP;
  END IF;
 END LOOP;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION app_private.food_revision_evidence_validate() FROM PUBLIC,menuminute_app,menuminute_worker;
CREATE TRIGGER food_revision_evidence_check BEFORE INSERT ON food_revisions FOR EACH ROW EXECUTE FUNCTION app_private.food_revision_evidence_validate();

-- Once an editor opts into paragraph mapping, every paragraph must be mapped at submission.
CREATE FUNCTION app_private.food_revision_evidence_submit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
DECLARE content jsonb;
BEGIN
 IF NEW.status='in_review' AND (OLD.status IS DISTINCT FROM NEW.status OR OLD.review_revision_id IS DISTINCT FROM NEW.review_revision_id) THEN
  SELECT r.content INTO content FROM food_revisions r WHERE r.id=NEW.review_revision_id AND r.entry_id=NEW.id;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(content->'sections') s WHERE s ? 'citations')
  AND EXISTS(SELECT 1 FROM jsonb_array_elements(content->'sections') s
   WHERE NOT (s ? 'citations') OR EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(s->'citations','[]'::jsonb)) c WHERE jsonb_array_length(c)=0))
  THEN RAISE EXCEPTION 'Map every paragraph to its evidence before review' USING ERRCODE='22023'; END IF;
 END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION app_private.food_revision_evidence_submit() FROM PUBLIC,menuminute_app,menuminute_worker;
CREATE TRIGGER food_revision_evidence_review BEFORE UPDATE OF status,review_revision_id ON food_entries FOR EACH ROW EXECUTE FUNCTION app_private.food_revision_evidence_submit();

-- Rank exact titles and reviewed aliases ahead of text search and approximate matches.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX food_entries_search_trgm_idx ON food_entries USING gin(lower(search_text) gin_trgm_ops) WHERE published_revision_id IS NOT NULL;
CREATE OR REPLACE FUNCTION app_private.food_public_list(p_kind text,p_query text,p_limit integer,p_offset integer)
RETURNS TABLE(entry jsonb) LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $fn$
 WITH q AS (SELECT lower(btrim(left(coalesce(p_query,''),100))) AS term)
 SELECT app_private.food_public_payload(e,r)
 FROM food_entries e JOIN food_revisions r ON r.entry_id=e.id AND r.id=e.published_revision_id CROSS JOIN q
 WHERE e.published_at IS NOT NULL AND r.approved AND r.reviewed_by IS NOT NULL AND r.reviewed_at IS NOT NULL
 AND (p_kind IS NULL OR p_kind='' OR e.kind=p_kind)
 AND (q.term='' OR to_tsvector('simple',e.search_text) @@ plainto_tsquery('simple',q.term)
   OR strpos(lower(e.search_text),q.term)>0
   OR (length(q.term)>=3 AND lower(e.search_text) % q.term)
   OR (length(q.term)>=3 AND similarity(lower(r.content->>'title'),q.term)>=0.35))
 ORDER BY CASE WHEN q.term='' THEN 0
   WHEN lower(r.content->>'title')=q.term OR e.slug=replace(q.term,' ','-') THEN 100
   WHEN EXISTS(SELECT 1 FROM food_aliases a WHERE a.entry_id=e.id AND a.normalized=q.term) THEN 90
   WHEN strpos(lower(r.content->>'title'),q.term)=1 THEN 80
   WHEN to_tsvector('simple',e.search_text) @@ plainto_tsquery('simple',q.term) THEN 60
   WHEN strpos(lower(e.search_text),q.term)>0 THEN 40 ELSE 10 END DESC,
   CASE WHEN q.term='' THEN 0 ELSE similarity(lower(r.content->>'title'),q.term) END DESC,
   e.published_at DESC,e.id
 LIMIT greatest(0,least(coalesce(p_limit,30),100))
 OFFSET greatest(0,least(coalesce(p_offset,0),50000));
$fn$;

-- Resolve published knowledge graph edges without loading an arbitrary first 100 entries.
CREATE OR REPLACE FUNCTION app_private.food_public_related(p_kind text,p_slug text,p_limit integer)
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
   SELECT target.id,0 FROM origin o
   CROSS JOIN LATERAL jsonb_array_elements(coalesce(o.content->'relatedEntries','[]'::jsonb)) edge
   JOIN food_entries target ON target.kind=edge->>'kind' AND target.slug=edge->>'slug' AND target.id<>o.id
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

