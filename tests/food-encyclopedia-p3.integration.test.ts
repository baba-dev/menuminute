import { describe, expect, it } from "vitest";
import { Pool } from "pg";
import { admin } from "./helpers";

describe("P3 editorial research and public isolation", () => {
  it("grants no direct research or article table access to web or worker", async () => {
    await admin(async (_db, pool) => {
      for (const role of ["menuminute_app", "menuminute_worker"]) {
        const result = await pool.query<{ allowed: boolean }>(
          "select has_table_privilege($1,'food_research_jobs','SELECT,INSERT,UPDATE,DELETE') or has_table_privilege($1,'food_entries','INSERT,UPDATE,DELETE') as allowed",
          [role]
        );
        expect(result.rows[0]?.allowed).toBe(false);
      }
      const result = await pool.query<{ rls: boolean }>(
        "select relrowsecurity and relforcerowsecurity as rls from pg_class where oid='food_research_jobs'::regclass"
      );
      expect(result.rows[0]?.rls).toBe(true);
      const matrix = await pool.query<{
        web_claim: boolean;
        worker_enqueue: boolean;
        worker_publish: boolean;
      }>(
        "select has_function_privilege('menuminute_app','app_private.food_research_claim()','EXECUTE') as web_claim,has_function_privilege('menuminute_worker','app_private.food_research_enqueue(jsonb,text)','EXECUTE') as worker_enqueue,has_function_privilege('menuminute_worker','app_private.food_editorial_command(text,text,jsonb,text)','EXECUTE') as worker_publish"
      );
      expect(matrix.rows[0]).toEqual({
        web_claim: false,
        worker_enqueue: false,
        worker_publish: false,
      });
    });
  });
  it("requires a live privileged actor for research and metrics", async () => {
    const pool = new Pool({ connectionString: process.env["DATABASE_URL"], max: 1 });
    try {
      await expect(pool.query("select app_private.food_editorial_metrics()")).rejects.toMatchObject(
        { code: "42501" }
      );
      await expect(
        pool.query("select app_private.food_research_enqueue('{}'::jsonb,$1)", [
          crypto.randomUUID(),
        ])
      ).rejects.toMatchObject({ code: "42501" });
      const related = await pool.query(
        "select * from app_private.food_public_related('dishes',$1,6)",
        [crypto.randomUUID()]
      );
      expect(related.rows).toEqual([]);
      const matched = await pool.query(
        "select * from app_private.food_public_menu_matches($1::text[])",
        [[crypto.randomUUID()]]
      );
      expect(matched.rows).toEqual([]);
    } finally {
      await pool.end();
    }
  });
});
