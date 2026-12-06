-- Read-only private revision inspection. Both selected revisions must belong to the entry.
CREATE FUNCTION app_private.food_editorial_revision(p_entry text,p_revision text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
BEGIN
 IF NOT app_private.food_editorial_access('read')
 THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE='42501'; END IF;
 RETURN (SELECT jsonb_build_object('id',r.id,'version',r.version,'digest',r.digest,
   'content',r.content,'approved',r.approved,'createdAt',r.created_at)
   FROM food_revisions r WHERE r.entry_id=p_entry AND r.id=p_revision);
END $fn$;
REVOKE ALL ON FUNCTION app_private.food_editorial_revision(text,text) FROM PUBLIC,menuminute_worker;
GRANT EXECUTE ON FUNCTION app_private.food_editorial_revision(text,text) TO menuminute_app;
