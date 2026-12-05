import { describe, expect, it } from "vitest";
import { Pool } from "pg";
import { admin, fixture } from "./helpers";
import {
  getPublicationSchedule,
  setPublicationSchedule,
} from "@/modules/food-encyclopedia/scheduling";
import { newEditorialDraft } from "@/modules/food-encyclopedia/editorial-template";
import {
  getPublishedFoodEntry,
  listPublishedFood,
  runEditorialCommand,
} from "@/modules/food-encyclopedia/editorial-service";

// Every test uses the isolated CI database after the ordered migration ledger.
const tables = [
  "food_entries",
  "food_revisions",
  "food_sources",
  "food_entry_sources",
  "food_aliases",
  "food_relations",
  "food_media",
  "food_editorial_events",
  "food_redirects",
  "food_candidates",
];

async function app<T>(fn: (pool: Pool) => Promise<T>): Promise<T> {
  const pool = new Pool({ connectionString: process.env["DATABASE_URL"], max: 1 });
  try {
    return await fn(pool);
  } finally {
    await pool.end();
  }
}

describe("Food Encyclopedia P2 database isolation", () => {
  it("has all private tables FORCE RLS and no app direct-table privileges", async () => {
    await admin(async (_db, pool) => {
      const res = await pool.query<{
        relname: string;
        relrowsecurity: boolean;
        relforcerowsecurity: boolean;
      }>(
        "select relname,relrowsecurity,relforcerowsecurity from pg_class where relname=any($1::text[])",
        [tables]
      );
      expect(res.rows.map((x) => x.relname).sort()).toEqual([...tables].sort());
      expect(res.rows.every((x) => x.relrowsecurity && x.relforcerowsecurity)).toBe(true);
    });
    await app(async (pool) => {
      for (const table of tables) {
        const result = await pool.query<{ can_read: boolean; can_write: boolean }>(
          "select has_table_privilege(current_user,$1,'SELECT') as can_read,has_table_privilege(current_user,$1,'INSERT') as can_write",
          [table]
        );
        expect(result.rows[0]?.can_read).toBe(false);
        expect(result.rows[0]?.can_write).toBe(false);
      }
    });
  });
  it("exposes only narrow functions to the runtime role", async () => {
    await app(async (pool) => {
      const r = await pool.query<{ public_read: boolean; editor_write: boolean }>(
        "select has_function_privilege(current_user,'app_private.food_public_entry(text,text)','EXECUTE') as public_read,has_function_privilege(current_user,'app_private.food_editorial_command(text,text,jsonb,text)','EXECUTE') as editor_write"
      );
      expect(r.rows[0]).toMatchObject({ public_read: true, editor_write: true });
    });
  });
  it("never exposes an unpublished entry through the public projection", async () => {
    const f = await fixture();
    const slug = "unreviewed-" + crypto.randomUUID().slice(0, 8);
    await admin(async (_db, pool) => {
      await pool.query(
        "INSERT INTO food_entries(kind,slug,created_by,updated_by) VALUES ('dishes',$1,$2,$2)",
        [slug, f.actor.userId]
      );
    });
    await app(async (pool) => {
      const r = await pool.query<{ entry: unknown }>(
        "SELECT app_private.food_public_entry($1,$2) AS entry",
        ["dishes", slug]
      );
      expect(r.rows[0]?.entry).toBeNull();
      const list = await pool.query<{ entry: unknown }>(
        "SELECT entry FROM app_private.food_public_list($1,$2,$3,$4)",
        ["dishes", slug, 20, 0]
      );
      expect(list.rows).toEqual([]);
    });
  });
  it("denies all unbound editorial mutations without session and step-up", async () => {
    await app(async (pool) => {
      await expect(
        pool.query("SELECT app_private.food_editorial_command($1,$2,$3::jsonb,$4)", [
          "create",
          "new",
          "{}",
          crypto.randomUUID(),
        ])
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        pool.query("SELECT app_private.food_import_candidates($1::jsonb,$2)", [
          "[]",
          crypto.randomUUID(),
        ])
      ).rejects.toMatchObject({ code: "42501" });
    });
  });
});

describe("Food Encyclopedia P2 publishing workflow", () => {
  it("attests artwork and preserves independently reviewed public revisions", async () => {
    const authorId = crypto.randomUUID();
    const reviewerId = crypto.randomUUID();
    const authorSession = crypto.randomUUID();
    const reviewerSession = crypto.randomUUID();
    const actor = (id: string, sessionId: string) => ({
      id,
      sessionId,
      email: `${id}@test.invalid`,
      name: "Synthetic editorial reviewer",
      twoFactorEnabled: true,
    });
    const author = actor(authorId, authorSession);
    const reviewer = actor(reviewerId, reviewerSession);
    const proof = async (who: typeof author) =>
      admin(async (_db, pool) => {
        await pool.query(
          "insert into auth_step_up(session_id,user_id,expires_at) values($1,$2,now()+interval '5 minutes') on conflict(session_id) do update set expires_at=excluded.expires_at",
          [who.sessionId, who.id]
        );
      });
    await admin(async (_db, pool) => {
      await pool.query(
        `insert into users(id,name,email,email_verified,two_factor_enabled,is_super_admin)
         values($1,'Synthetic editorial author',$2,true,true,true),
               ($3,'Synthetic editorial reviewer',$4,true,true,true)`,
        [author.id, author.email, reviewer.id, reviewer.email]
      );
      await pool.query(
        "insert into sessions(id,token,user_id,expires_at) values($1,$2,$3,now()+interval '1 hour'),($4,$5,$6,now()+interval '1 hour')",
        [
          authorSession,
          crypto.randomUUID(),
          authorId,
          reviewerSession,
          crypto.randomUUID(),
          reviewerId,
        ]
      );
    });
    const slug = "synthetic-editorial-" + crypto.randomUUID().slice(0, 8);
    const draft = {
      ...newEditorialDraft("dishes", slug),
      imagePath: "/assets/food/dishes/synthetic.webp",
      imageAlt: "Synthetic illustration used only for an isolated integration test",
      aliases: ["synthetic-original-alias"],
      sourceUrls: ["https://example.test/source-one", "https://example.test/source-two"],
    };
    const command = async (
      who: typeof author,
      action: Parameters<typeof runEditorialCommand>[1],
      target: string,
      data: Parameters<typeof runEditorialCommand>[3]
    ) => {
      await proof(who);
      return runEditorialCommand(who, action, target, data);
    };
    try {
      const created = await command(author, "create", "new", { content: draft });
      const id = created.id;
      const revisionId = created.revisionId!;
      expect(await getPublishedFoodEntry("dishes", slug)).toBeNull();
      await command(author, "submit", id, { expectedVersion: 1 });
      await expect(command(author, "approve", id, { expectedVersion: 1 })).rejects.toThrow();
      await expect(command(reviewer, "approve", id, { expectedVersion: 1 })).rejects.toThrow();
      await command(author, "media.approve", id, {
        path: draft.imagePath,
        license: "owned",
        attribution: "Synthetic test asset",
      });
      await command(reviewer, "approve", id, { expectedVersion: 1 });
      const due = new Date(Date.now() + 60_000).toISOString();
      await proof(author);
      await setPublicationSchedule(author, id, 1, due, crypto.randomUUID());
      expect(await getPublicationSchedule(author, id)).toMatchObject({ status: "pending" });
      expect(await getPublishedFoodEntry("dishes", slug)).toBeNull();
      await proof(author);
      await setPublicationSchedule(author, id, 1, null, crypto.randomUUID());
      expect(await getPublicationSchedule(author, id)).toMatchObject({ status: "cancelled" });
      await proof(author);
      await setPublicationSchedule(author, id, 1, due, crypto.randomUUID());
      await app(async (pool) => {
        await expect(
          pool.query("select app_private.food_publication_schedule_tick()")
        ).rejects.toMatchObject({ code: "42501" });
      });
      await admin(async (_, pool) => {
        await pool.query(
          "update food_publication_schedules set due_at=clock_timestamp()-interval '1 second' where entry_id=$1 and status='pending'",
          [id]
        );
      });
      const worker = new Pool({ connectionString: process.env["WORKER_DATABASE_URL"], max: 1 });
      try {
        await worker.query("select app_private.food_publication_schedule_tick()");
      } finally {
        await worker.end();
      }
      expect(await getPublicationSchedule(author, id)).toMatchObject({ status: "published" });
      expect(await getPublishedFoodEntry("dishes", slug)).toMatchObject({
        title: draft.title,
        status: "published",
      });
      await command(author, "save", id, {
        expectedVersion: 1,
        content: { ...draft, title: "An unpublished correction", aliases: ["new-draft-alias"] },
      });
      expect(await getPublishedFoodEntry("dishes", slug)).toMatchObject({ title: draft.title });
      expect(await listPublishedFood("dishes", "new-draft-alias")).toEqual([]);
      await command(author, "restore", id, { expectedVersion: 2, revisionId });
      expect(await listPublishedFood("dishes", "synthetic-original-alias")).toEqual(
        expect.arrayContaining([expect.objectContaining({ slug })])
      );
      await command(author, "unpublish", id, { expectedVersion: 2 });
      expect(await getPublishedFoodEntry("dishes", slug)).toBeNull();
      await admin(async (_db, pool) => {
        const events = await pool.query<{ action: string }>(
          "select action from food_editorial_events where entry_id=$1",
          [id]
        );
        expect(events.rows.map((row) => row.action)).toContain("media.approve");
      });
    } finally {
      // Keep synthetic editorial content out of every later public test, even on failure.
      await admin(async (_db, pool) => {
        await pool.query(
          "update food_entries set published_revision_id=null,published_at=null,status='archived',search_text='' where kind='dishes' and slug=$1",
          [slug]
        );
      });
    }
  });
});
