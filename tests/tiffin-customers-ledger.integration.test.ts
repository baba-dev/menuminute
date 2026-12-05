import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import {
  addLedgerEntry,
  archiveCustomer,
  eraseCustomer,
  issueCustomerLink,
  listCustomers,
  readDues,
  readLedger,
  revokeCustomerLink,
  saveCustomer,
} from "../src/modules/tiffin/customers";
import { seed, sql } from "./helpers/tiffin-booking-seed";

beforeEach(() => vi.stubEnv("TIFFIN_ENABLED", "true"));
afterEach(() => vi.unstubAllEnvs());

const phone = () => `+9198${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
async function setup(paid = true) {
  const o = await seed({ paid });
  const c = await saveCustomer(o.actor, o.outletId, { name: "Meera Iyer", phone: phone() });
  return { o, c };
}
const topUp = (
  o: { actor: { userId: string }; outletId: string },
  customerId: string,
  amount: string,
  key = crypto.randomUUID()
) =>
  addLedgerEntry(o.actor, o.outletId, {
    customerId,
    kind: "top_up",
    amountMinor: amount,
    reasonCode: "upi",
    idempotencyKey: key,
  });

describe("tiffin customers", () => {
  it("creates, edits, lists with balance, archives and restores", async () => {
    const { o, c } = await setup();
    expect(c).toMatchObject({ name: "Meera Iyer", status: "active", areaId: null });
    const edited = await saveCustomer(o.actor, o.outletId, {
      id: c.id,
      name: "Meera I.",
      phone: c.phone!,
      areaId: o.area,
      address: " 4 Hill Road ",
      notes: "",
    });
    expect(edited).toMatchObject({
      name: "Meera I.",
      areaId: o.area,
      address: "4 Hill Road",
      notes: null,
    });
    expect((await listCustomers(o.actor, o.outletId))[0]).toMatchObject({
      id: c.id,
      balanceMinor: "0",
      hasLink: false,
    });
    await archiveCustomer(o.actor, o.outletId, { id: c.id, archived: true });
    expect((await listCustomers(o.actor, o.outletId))[0]!.status).toBe("archived");
    await archiveCustomer(o.actor, o.outletId, { id: c.id, archived: false });
    expect((await listCustomers(o.actor, o.outletId))[0]!.status).toBe("active");
  });

  it("rejects duplicate active phones, bad phones and foreign areas", async () => {
    const { o, c } = await setup();
    await expect(
      saveCustomer(o.actor, o.outletId, { name: "Dup", phone: c.phone! })
    ).rejects.toThrow("Customer already exists");
    await expect(
      saveCustomer(o.actor, o.outletId, { name: "Bad", phone: "98765" })
    ).rejects.toThrow();
    await expect(saveCustomer(o.actor, o.outletId, { name: "", phone: phone() })).rejects.toThrow();
    const other = await seed({ paid: true });
    await expect(
      saveCustomer(o.actor, o.outletId, { name: "X", phone: phone(), areaId: other.area })
    ).rejects.toThrow();
    await expect(
      saveCustomer(o.actor, o.outletId, { name: "X", phone: phone(), extra: 1 } as never)
    ).rejects.toThrow();
  });

  it("needs the Ordering plan to write but still lists after a lapse", async () => {
    const { o } = await setup();
    const free = await seed({ paid: false });
    await expect(
      saveCustomer(free.actor, free.outletId, { name: "A", phone: phone() })
    ).rejects.toThrow();
    await expect(topUp(free, "x", "100")).rejects.toThrow();
    expect(await listCustomers(free.actor, free.outletId)).toEqual([]);
    expect(await listCustomers(o.actor, o.outletId)).toHaveLength(1);
  });

  it("denies other tenants everywhere", async () => {
    const { o, c } = await setup();
    const other = await seed({ paid: true });
    await expect(listCustomers(other.actor, o.outletId)).rejects.toThrow();
    await expect(
      saveCustomer(other.actor, o.outletId, { name: "Hack", phone: phone() })
    ).rejects.toThrow();
    await expect(
      archiveCustomer(other.actor, o.outletId, { id: c.id, archived: true })
    ).rejects.toThrow();
    await expect(readLedger(other.actor, o.outletId, { customerId: c.id })).rejects.toThrow();
    await expect(
      topUp({ actor: other.actor, outletId: o.outletId }, c.id, "100")
    ).rejects.toThrow();
    await expect(
      archiveCustomer(other.actor, other.outletId, { id: c.id, archived: true })
    ).rejects.toThrow("Customer not allowed");
    await expect(readDues(other.actor, o.outletId)).rejects.toThrow();
  });

  it("issues the link once, stores only its hash, rotates and revokes", async () => {
    const { o, c } = await setup();
    const a = await issueCustomerLink(o.actor, o.outletId, { id: c.id });
    expect(a.token).toMatch(/^[0-9a-f]{64}$/);
    const rows = await sql<{ link_token_hash: string }>(
      "select link_token_hash from tiffin_customers where id=$1",
      [c.id]
    );
    expect(rows[0]!.link_token_hash).toBe(createHash("sha256").update(a.token).digest("hex"));
    expect((await listCustomers(o.actor, o.outletId))[0]!.hasLink).toBe(true);
    const b = await issueCustomerLink(o.actor, o.outletId, { id: c.id });
    expect(b.token).not.toBe(a.token);
    const after = await sql<{ link_token_hash: string }>(
      "select link_token_hash from tiffin_customers where id=$1",
      [c.id]
    );
    expect(after[0]!.link_token_hash).not.toBe(rows[0]!.link_token_hash);
    await revokeCustomerLink(o.actor, o.outletId, { id: c.id });
    expect((await listCustomers(o.actor, o.outletId))[0]!.hasLink).toBe(false);
  });

  it("erases personal data in place and keeps the ledger sum", async () => {
    const { o, c } = await setup();
    await issueCustomerLink(o.actor, o.outletId, { id: c.id });
    await topUp(o, c.id, "50000");
    await eraseCustomer(o.actor, o.outletId, { id: c.id });
    const row = (
      await sql<Record<string, unknown>>("select * from tiffin_customers where id=$1", [c.id])
    )[0]!;
    expect(row).toMatchObject({
      name: "Erased customer",
      phone: null,
      address: null,
      notes: null,
      link_token_hash: null,
      status: "erased",
    });
    const sum = await sql<{ s: string }>(
      "select sum(amount_minor)::text s from tiffin_ledger_entries where customer_id=$1",
      [c.id]
    );
    expect(sum[0]!.s).toBe("50000");
    expect(await listCustomers(o.actor, o.outletId)).toEqual([]);
    await expect(
      saveCustomer(o.actor, o.outletId, { id: c.id, name: "Back", phone: phone() })
    ).rejects.toThrow();
  });
});

describe("tiffin ledger", () => {
  it("derives the balance, reverses an entry exactly once and lists newest first", async () => {
    const { o, c } = await setup();
    const t1 = await topUp(o, c.id, "100000");
    await addLedgerEntry(o.actor, o.outletId, {
      customerId: c.id,
      kind: "adjustment",
      amountMinor: "-2500",
      reasonCode: "correction",
      idempotencyKey: crypto.randomUUID(),
    });
    let ledger = await readLedger(o.actor, o.outletId, { customerId: c.id });
    expect(ledger.balanceMinor).toBe("97500");
    await addLedgerEntry(o.actor, o.outletId, {
      customerId: c.id,
      kind: "reversal",
      reversesEntryId: t1.id,
      reasonCode: "refund",
      idempotencyKey: crypto.randomUUID(),
    });
    ledger = await readLedger(o.actor, o.outletId, { customerId: c.id });
    expect(ledger.balanceMinor).toBe("-2500");
    expect(ledger.entries.find((e) => e.id === t1.id)!.reversed).toBe(true);
    await expect(
      addLedgerEntry(o.actor, o.outletId, {
        customerId: c.id,
        kind: "reversal",
        reversesEntryId: t1.id,
        reasonCode: "refund",
        idempotencyKey: crypto.randomUUID(),
      })
    ).rejects.toThrow("Entry already reversed");
    const dues = await readDues(o.actor, o.outletId);
    expect(dues).toEqual([expect.objectContaining({ customerId: c.id, balanceMinor: "-2500" })]);
  });

  it("is idempotent per key and conflicts on a different payload", async () => {
    const { o, c } = await setup();
    const key = crypto.randomUUID();
    const first = await topUp(o, c.id, "1000", key);
    const again = await topUp(o, c.id, "1000", key);
    expect(again).toMatchObject({ id: first.id, isDuplicate: true });
    await expect(topUp(o, c.id, "2000", key)).rejects.toThrow("Ledger key reused");
    expect((await readLedger(o.actor, o.outletId, { customerId: c.id })).balanceMinor).toBe("1000");
  });

  it("validates kinds, signs, reasons and money formats", async () => {
    const { o, c } = await setup();
    const bad = (extra: Record<string, unknown>) =>
      addLedgerEntry(o.actor, o.outletId, {
        customerId: c.id,
        kind: "top_up",
        amountMinor: "100",
        reasonCode: "cash",
        idempotencyKey: crypto.randomUUID(),
        ...extra,
      } as never);
    await expect(bad({ amountMinor: "-100" })).rejects.toThrow();
    await expect(bad({ amountMinor: "0" })).rejects.toThrow();
    await expect(bad({ amountMinor: "1.5" })).rejects.toThrow();
    await expect(bad({ amountMinor: 100 })).rejects.toThrow();
    await expect(bad({ reasonCode: "refund" })).rejects.toThrow("Invalid ledger entry");
    await expect(bad({ kind: "meal_deduction" })).rejects.toThrow();
    await expect(bad({ kind: "adjustment", reasonCode: "cash" })).rejects.toThrow(
      "Invalid ledger entry"
    );
    await expect(bad({ note: "free text" })).rejects.toThrow();
  });

  it("rejects update, delete and truncate for every role including the owner", async () => {
    const { o, c } = await setup();
    const e = await topUp(o, c.id, "1000");
    await expect(
      sql("update tiffin_ledger_entries set amount_minor=1 where id=$1", [e.id])
    ).rejects.toThrow(/append-only/);
    await expect(sql("delete from tiffin_ledger_entries where id=$1", [e.id])).rejects.toThrow(
      /append-only/
    );
    await expect(sql("truncate tiffin_ledger_entries")).rejects.toThrow(
      /append-only|cannot truncate/
    );
    const acl = await sql<{ app: boolean; worker: boolean; pub: boolean }>(
      `select has_table_privilege('menuminute_app','tiffin_ledger_entries','select,insert,update,delete') app,
        has_table_privilege('menuminute_worker','tiffin_ledger_entries','select,insert,update,delete') worker,
        has_table_privilege('public','tiffin_ledger_entries','select') pub`
    );
    expect(acl[0]).toEqual({ app: false, worker: false, pub: false });
  });

  it("keeps the sum correct under concurrent top-ups", async () => {
    const { o, c } = await setup();
    await Promise.all(Array.from({ length: 12 }, () => topUp(o, c.id, "100")));
    expect((await readLedger(o.actor, o.outletId, { customerId: c.id })).balanceMinor).toBe("1200");
  });

  it("function ACLs: app only, never PUBLIC or the worker", async () => {
    const r = await sql<{ proc: string; app: boolean; worker: boolean; pub: boolean }>(
      `select p.proname proc,has_function_privilege('menuminute_app',p.oid,'execute') app,
        has_function_privilege('menuminute_worker',p.oid,'execute') worker,
        has_function_privilege('public',p.oid,'execute') pub
       from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='app_private'
        and p.proname in ('tiffin_customer_save','tiffin_customer_archive','tiffin_customer_erase','tiffin_customer_list',
         'tiffin_customer_link_issue','tiffin_customer_link_revoke','tiffin_ledger_add','tiffin_ledger_read','tiffin_dues_read')`
    );
    expect(r).toHaveLength(9);
    for (const x of r) expect(x, x.proc).toMatchObject({ app: true, worker: false, pub: false });
  });
});
