import { describe, expect, it, vi } from "vitest";
import { Pool } from "pg";
import { admin, fixture } from "./helpers";
import {
  getAtlasPreference,
  setAtlasPreference,
} from "@/modules/food-encyclopedia/menu-preference";
import { withActor } from "@/modules/tenancy/service";
import { sql } from "drizzle-orm";
import { runEditorialCommand } from "@/modules/food-encyclopedia/editorial-service";
import { newEditorialDraft } from "@/modules/food-encyclopedia/editorial-template";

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

describe("Delegated editorial capability isolation", () => {
  it("permits scoped draft commands without platform admin elevation and rejects reviewer/publisher bypass", async () => {
    const id = crypto.randomUUID();
    const sessionId = crypto.randomUUID();
    const email = id + "@test.invalid";
    await admin(async (_db, pool) => {
      await pool.query(
        "insert into users(id,name,email,email_verified,two_factor_enabled,is_super_admin) values($1,'Scoped author',$2,true,true,false)",
        [id, email]
      );
      await pool.query(
        "insert into sessions(id,token,user_id,expires_at) values($1,$2,$3,now()+interval '1 hour')",
        [sessionId, crypto.randomUUID(), id]
      );
      await pool.query(
        "insert into food_editorial_roles(user_id,role,granted_by) values($1,'author',$1)",
        [id]
      );
    });
    const actor = { id, sessionId, email, name: "Scoped author", twoFactorEnabled: true };
    const proof = () =>
      admin(async (_db, pool) => {
        await pool.query(
          "insert into auth_step_up(session_id,user_id,expires_at) values($1,$2,now()+interval '5 minutes') on conflict(session_id) do update set expires_at=excluded.expires_at",
          [sessionId, id]
        );
      });
    const slug = "scoped-" + crypto.randomUUID().slice(0, 8);
    try {
      const auth = await withActor({ userId: id, sessionId }, async (tx) =>
        tx.execute<{ roles: string[]; root: boolean }>(
          sql`select app_private.food_editorial_current_roles() as roles,app_private.is_super_admin(${id}) as root`
        )
      );
      expect(auth.rows[0]).toEqual({ roles: ["author"], root: false });
      await proof();
      const draft = await runEditorialCommand(actor, "create", "new", {
        content: newEditorialDraft("dishes", slug),
      });
      expect(draft.status).toBe("draft");
      await proof();
      await expect(
        runEditorialCommand(actor, "approve", draft.id, { expectedVersion: 1 })
      ).rejects.toThrow();
      await expect(
        runEditorialCommand(actor, "publish", draft.id, { expectedVersion: 1 })
      ).rejects.toThrow();
      await admin(async (_db, pool) => {
        await pool.query("delete from food_editorial_roles where user_id=$1", [id]);
      });
      await expect(
        runEditorialCommand(actor, "save", draft.id, {
          expectedVersion: 1,
          content: newEditorialDraft("dishes", slug),
        })
      ).rejects.toThrow();
    } finally {
      await admin(async (_db, pool) => {
        await pool.query("delete from food_editorial_roles where user_id=$1", [id]);
        await pool.query("delete from auth_step_up where session_id=$1", [sessionId]);
        await pool.query("delete from sessions where id=$1", [sessionId]);
      });
    }
  });
});

describe("Merchant preference isolation", () => {
  it("requires outlet authority, rejects stale versions and respects explicit opt-out", async () => {
    const a = await fixture();
    const b = await fixture();
    vi.stubEnv("FOOD_ATLAS_MENU_SELF_SERVICE_ENABLED", "true");
    try {
      expect(await getAtlasPreference(a.actor, a.outlet.id)).toEqual({
        enabled: false,
        version: 0,
      });
      await expect(getAtlasPreference(a.actor, b.outlet.id)).rejects.toThrow();
      await expect(
        setAtlasPreference(a.actor, b.outlet.id, { enabled: true, version: 0 })
      ).rejects.toThrow();
      expect(await setAtlasPreference(a.actor, a.outlet.id, { enabled: true, version: 0 })).toEqual(
        { enabled: true, version: 1 }
      );
      await expect(
        setAtlasPreference(a.actor, a.outlet.id, { enabled: false, version: 0 })
      ).rejects.toThrow();
      expect(
        await setAtlasPreference(a.actor, a.outlet.id, { enabled: false, version: 1 })
      ).toEqual({ enabled: false, version: 2 });
      expect(await getAtlasPreference(b.actor, b.outlet.id)).toEqual({
        enabled: false,
        version: 0,
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
