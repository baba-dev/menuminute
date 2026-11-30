import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ session: null as null | { userId: string } }));
vi.mock("@/lib/auth", () => ({
  auth: async () =>
    mocks.session
      ? { user: { id: mocks.session.userId, emailVerified: true }, session: { id: "test-session" } }
      : null,
}));

import { listAreas, saveArea, deleteArea } from "../src/modules/tiffin/service";
import { seed, sql } from "./helpers/tiffin-booking-seed";

beforeEach(() => {
  vi.stubEnv("TIFFIN_ENABLED", "true");
  mocks.session = null;
});
afterEach(() => vi.unstubAllEnvs());

describe("tiffin delivery areas", () => {
  it("adds, renames, lists and deletes with an audit row each", async () => {
    const o = await seed();
    const a = await saveArea(o.actor, o.outletId, { name: "  Koramangala " });
    expect(a.name).toBe("Koramangala");
    const renamed = await saveArea(o.actor, o.outletId, { id: a.id, name: "Indiranagar" });
    expect(renamed).toEqual({ id: a.id, name: "Indiranagar" });
    const names = (await listAreas(o.actor, o.outletId)).map((x) => x.name);
    expect(names).toContain("Indiranagar");
    expect(names).not.toContain("Koramangala");
    expect(await deleteArea(o.actor, o.outletId, { id: a.id })).toEqual({
      id: a.id,
      deleted: true,
    });
    const audits = await sql<{ action: string }>(
      "select action from audit_logs where restaurant_id=$1 and action like 'tiffin.area.%' order by created_at",
      [o.outletId]
    );
    expect(audits.map((x) => x.action)).toEqual([
      "tiffin.area.save",
      "tiffin.area.save",
      "tiffin.area.delete",
    ]);
  });

  it("rejects duplicate names case-insensitively, invalid input and the 51st area", async () => {
    const o = await seed();
    await saveArea(o.actor, o.outletId, { name: "Zone A" });
    await expect(saveArea(o.actor, o.outletId, { name: "zone a" })).rejects.toThrow(
      "Area already exists"
    );
    await expect(saveArea(o.actor, o.outletId, { name: "   " })).rejects.toThrow();
    await expect(saveArea(o.actor, o.outletId, { name: "x".repeat(61) })).rejects.toThrow();
    await expect(
      saveArea(o.actor, o.outletId, { name: "ok", extra: true } as never)
    ).rejects.toThrow();
    const existing = (await listAreas(o.actor, o.outletId)).length;
    for (let i = existing; i < 50; i++) await saveArea(o.actor, o.outletId, { name: `Area ${i}` });
    await expect(saveArea(o.actor, o.outletId, { name: "One too many" })).rejects.toThrow(
      "Area limit reached"
    );
  });

  it("denies other tenants and unknown ids identically", async () => {
    const a = await seed();
    const b = await seed();
    await expect(listAreas(b.actor, a.outletId)).rejects.toThrow();
    await expect(saveArea(b.actor, a.outletId, { name: "Hack" })).rejects.toThrow();
    await expect(deleteArea(b.actor, a.outletId, { id: a.area })).rejects.toThrow();
    await expect(deleteArea(a.actor, a.outletId, { id: b.area })).rejects.toThrow(
      "Area not allowed"
    );
    await expect(saveArea(a.actor, a.outletId, { id: b.area, name: "Steal" })).rejects.toThrow(
      "Area not allowed"
    );
    expect((await listAreas(b.actor, b.outletId)).some((x) => x.id === b.area)).toBe(true);
  });

  it("flag off is not found", async () => {
    const o = await seed();
    vi.stubEnv("TIFFIN_ENABLED", "false");
    await expect(listAreas(o.actor, o.outletId)).rejects.toThrow();
  });

  it("function ACLs: app only, never PUBLIC or the worker", async () => {
    const r = await sql<{ proc: string; app: boolean; worker: boolean; pub: boolean }>(
      `select p.oid::regprocedure::text proc,
        has_function_privilege('menuminute_app',p.oid,'execute') app,
        has_function_privilege('menuminute_worker',p.oid,'execute') worker,
        has_function_privilege('public',p.oid,'execute') pub
       from pg_proc p join pg_namespace n on n.oid=p.pronamespace
       where n.nspname='app_private' and p.proname in ('tiffin_area_list','tiffin_area_save','tiffin_area_delete')`
    );
    expect(r).toHaveLength(3);
    for (const x of r) expect(x).toMatchObject({ app: true, worker: false, pub: false });
  });
});
