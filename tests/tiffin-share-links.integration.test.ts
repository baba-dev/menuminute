import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";

const mocks = vi.hoisted(() => ({ session: null as null | { userId: string } }));
vi.mock("@/lib/auth", () => ({
  auth: async () =>
    mocks.session
      ? { user: { id: mocks.session.userId, emailVerified: true }, session: { id: "test-session" } }
      : null,
}));

import { admin } from "./helpers";
import {
  createShareLink,
  listShareLinks,
  readSharedJobCard,
  revokeShareLink,
} from "../src/modules/tiffin/share-links";
import { sql } from "./helpers/tiffin-booking-seed";
import { bookAt, seedTomorrow } from "./helpers/tiffin-book-at";

beforeEach(() => {
  vi.stubEnv("TIFFIN_ENABLED", "true");
  mocks.session = null;
});
afterEach(() => vi.unstubAllEnvs());

const sha = (t: string) => createHash("sha256").update(t).digest("hex");

async function setup(view: "prep" | "packing" | "route" = "route") {
  const { o, tomorrow } = await seedTomorrow({ paid: true });
  await bookAt(o, tomorrow, { mode: "delivery", name: "Asha Rao", notes: "Private note 555" });
  const link = await createShareLink(o.actor, o.outletId, { date: tomorrow, slot: "lunch", view });
  return { o, tomorrow, link };
}

describe("tiffin share links", () => {
  it("returns the token once and stores only its hash", async () => {
    const { o, link } = await setup();
    expect(link.token).toMatch(/^[0-9a-f]{64}$/);
    const rows = await sql<Record<string, unknown>>(
      "select * from tiffin_share_links where outlet_id=$1",
      [o.outletId]
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!["token_hash"]).toBe(sha(link.token));
    expect(JSON.stringify(rows[0])).not.toContain(link.token);
    const listed = await listShareLinks(o.actor, o.outletId);
    expect(JSON.stringify(listed)).not.toContain(link.token);
    expect(listed[0]).toMatchObject({ id: link.id, view: "route", slot: "lunch" });
  });

  it("route view shows stops; the link only exposes its own view", async () => {
    const { link } = await setup("route");
    const card = await readSharedJobCard(link.token);
    expect(card?.view).toBe("route");
    expect(card?.route?.[0]?.stops[0]).toMatchObject({
      address: "12 Rose Lane",
      customerPhone: "+919876543210",
      notes: "Ring twice",
    });
    expect(card?.prep).toBeUndefined();
    expect(card?.packing).toBeUndefined();
    expect(JSON.stringify(card)).not.toMatch(/organization|org_/i);
  });

  it("prep view has totals only, no personal data", async () => {
    const { link } = await setup("prep");
    const card = await readSharedJobCard(link.token);
    expect(card?.prep?.combos[0]).toMatchObject({ name: "Veg Thali", quantity: 3 });
    expect(card?.route).toBeUndefined();
    expect(card?.packing).toBeUndefined();
    expect(JSON.stringify(card)).not.toMatch(/Asha|9876543210|Rose Lane|Private note/);
  });

  it("packing view has first names and combo lines, no phone, address or notes", async () => {
    const { link } = await setup("packing");
    const card = await readSharedJobCard(link.token);
    expect(card?.packing?.[0]).toMatchObject({ customerName: "Asha", fulfillmentMode: "delivery" });
    expect(card?.packing?.[0]?.lines[0]?.name).toBe("Veg Thali");
    expect(JSON.stringify(card)).not.toMatch(/Rao|9876543210|Rose Lane|Private note|Ring twice/);
    expect(card?.route).toBeUndefined();
  });

  it("every non-match returns null: unknown, malformed, expired, revoked, inactive, flag off", async () => {
    const { o, link } = await setup();
    expect(await readSharedJobCard("0".repeat(64))).toBeNull();
    expect(await readSharedJobCard("not-a-token")).toBeNull();
    expect(await readSharedJobCard("")).toBeNull();
    expect(await readSharedJobCard(link.token)).not.toBeNull();

    vi.stubEnv("TIFFIN_ENABLED", "false");
    expect(await readSharedJobCard(link.token)).toBeNull();
    vi.stubEnv("TIFFIN_ENABLED", "true");

    await sql("update restaurants set is_active=false where id=$1", [o.outletId]);
    expect(await readSharedJobCard(link.token)).toBeNull();
    await sql("update restaurants set is_active=true where id=$1", [o.outletId]);

    await sql("update tiffin_share_links set expires_at=now()-interval '1 minute' where id=$1", [
      link.id,
    ]);
    expect(await readSharedJobCard(link.token)).toBeNull();
    await sql("update tiffin_share_links set expires_at=now()+interval '1 day' where id=$1", [
      link.id,
    ]);
    expect(await readSharedJobCard(link.token)).not.toBeNull();

    await revokeShareLink(o.actor, o.outletId, { id: link.id });
    expect(await readSharedJobCard(link.token)).toBeNull();
    // Revoking twice is harmless.
    await revokeShareLink(o.actor, o.outletId, { id: link.id });
  });

  it("creation needs the Ordering plan, write access and a future expiry", async () => {
    const free = await seedTomorrow({ paid: false });
    await expect(
      createShareLink(free.o.actor, free.o.outletId, {
        date: free.tomorrow,
        slot: "lunch",
        view: "prep",
      })
    ).rejects.toThrow();
    const { o, tomorrow } = await seedTomorrow({ paid: true });
    await expect(
      createShareLink(o.actor, o.outletId, { date: "2020-01-01", slot: "lunch", view: "prep" })
    ).rejects.toThrow();
    await expect(
      createShareLink(o.actor, o.outletId, {
        date: tomorrow,
        slot: "brunch",
        view: "prep",
      } as never)
    ).rejects.toThrow();
    await expect(
      createShareLink(o.actor, o.outletId, {
        date: tomorrow,
        slot: "lunch",
        view: "prep",
        extra: 1,
      } as never)
    ).rejects.toThrow();
  });

  it("other tenants cannot create, list or revoke", async () => {
    const { o, tomorrow, link } = await setup();
    const other = await seedTomorrow({ paid: true });
    await expect(
      createShareLink(other.o.actor, o.outletId, { date: tomorrow, slot: "lunch", view: "prep" })
    ).rejects.toThrow();
    await expect(listShareLinks(other.o.actor, o.outletId)).rejects.toThrow();
    await expect(revokeShareLink(other.o.actor, o.outletId, { id: link.id })).rejects.toThrow();
    await expect(revokeShareLink(o.actor, o.outletId, { id: "nope" })).rejects.toThrow(
      "Share link not allowed"
    );
    expect(await readSharedJobCard(link.token)).not.toBeNull();
  });

  it("the table and the reader have the intended privileges", async () => {
    const t = await sql<{ app: boolean; worker: boolean; pub: boolean }>(
      `select has_table_privilege('menuminute_app','tiffin_share_links','select') app,
        has_table_privilege('menuminute_worker','tiffin_share_links','select') worker,
        has_table_privilege('public','tiffin_share_links','select') pub`
    );
    expect(t[0]).toEqual({ app: false, worker: false, pub: false });
    const f = await sql<{ proc: string; app: boolean; worker: boolean; pub: boolean }>(
      `select p.proname proc, has_function_privilege('menuminute_app',p.oid,'execute') app,
        has_function_privilege('menuminute_worker',p.oid,'execute') worker,
        has_function_privilege('public',p.oid,'execute') pub
       from pg_proc p join pg_namespace n on n.oid=p.pronamespace
       where n.nspname='app_private' and p.proname in ('tiffin_share_create','tiffin_share_revoke',
        'tiffin_share_list','tiffin_share_read','tiffin_job_card_core')`
    );
    for (const x of f)
      expect(x, x.proc).toMatchObject({
        app: x.proc !== "tiffin_job_card_core",
        worker: false,
        pub: false,
      });
    expect(f).toHaveLength(5);
    void admin;
  });
});
