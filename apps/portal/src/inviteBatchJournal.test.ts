import { expect, it } from "vitest";
import type { Kv } from "@mini/sdk";
import { inviteBatchJournal, type InviteBatchScope } from "./inviteBatchJournal";

function need<T>(v: T | null | undefined, what: string): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const scope: InviteBatchScope = { account: "fixture", org: "team", issuer: "author", hostWorkspace: "fixture/workspace" };
const key1 = "aaaaaaaa-1234-4123-a123-0123456789ab", key2 = "bbbbbbbb-1234-4123-a123-0123456789ab", key3 = "cccccccc-1234-4123-a123-0123456789ab";
function fixture() {
  const saved = new Map<string, unknown>();
  const kv = {
    get: async (key: string) => structuredClone(saved.get(key)),
    compareExchange: async (key: string, before: unknown, next: unknown) => {
      if (JSON.stringify(saved.get(key)) !== JSON.stringify(before)) return false;
      if (next === undefined) saved.delete(key); else saved.set(key, structuredClone(next));
      return true;
    },
  } as Pick<Kv, "get" | "compareExchange">;
  return { kv, saved };
}

it("recovers confirmed, uncertain and unattempted references without any recipient material", async () => {
  const { kv, saved } = fixture();
  const j = inviteBatchJournal(kv, scope);
  const prepared = need(await j.prepare([key1, key2, key3]), "journal entry");
  const first = need(await j.beforeCreate(prepared, key1), "journal entry");
  const confirmed = need(await j.confirmed(first, key1), "journal entry");
  await j.beforeCreate(confirmed, key2);
  const reopened = inviteBatchJournal(kv, scope);
  const snapshot = need(await reopened.read(), "journal entry");
  expect(snapshot.entries).toEqual([{ operation: key1, phase: "confirmed" }, { operation: key2, phase: "uncertain" }, { operation: key3, phase: "planned" }]);
  expect(await reopened.beforeCreate(snapshot, key1)).toBeUndefined();
  expect(await reopened.beforeCreate(snapshot, key2)).toBeUndefined();
  const durable = JSON.stringify([...saved.entries()]);
  for (const word of ["author", "fixture/", "recipient", "email", "message", "token", "url", "role"]) expect(durable).not.toContain(word);
});

it("does not read another account, issuer, organisation or workspace's batch", async () => {
  const { kv, saved } = fixture();
  const original = inviteBatchJournal(kv, scope);
  const entry = need(await original.prepare([key1]), "journal entry");
  for (const different of [{ account: "other" }, { org: "other" }, { issuer: "other" }, { hostWorkspace: "fixture/other" }]) {
    const other = inviteBatchJournal(kv, { ...scope, ...different });
    expect(await other.read()).toBeUndefined();
    await expect(other.discard(entry)).rejects.toThrow("verify");
  }
  const [key] = [...saved.keys()];
  saved.set(need(key, "saved key"), { ...entry, binding: "other" });
  await expect(original.read()).rejects.toThrow("verify");
});

it("allows only one view to reserve a reviewed operation, and refuses a stale clear", async () => {
  const { kv } = fixture();
  const a = inviteBatchJournal(kv, scope), b = inviteBatchJournal(kv, scope);
  const first = need(await a.prepare([key1]), "journal entry");
  expect(await b.prepare([key2])).toBeUndefined();
  const [ra, rb] = await Promise.all([a.beforeCreate(first, key1), b.beforeCreate(first, key1)]);
  expect([ra, rb].filter(Boolean)).toHaveLength(1);
  expect(await b.discard(first)).toBe(false);
  expect(await b.discard(need(ra ?? rb, "reserved entry"))).toBe(true);
  expect(await a.read()).toBeUndefined();
});

it("never falls back to unguarded writes or reads records with unexpected fields", async () => {
  const { kv, saved } = fixture();
  await expect(inviteBatchJournal({ get: kv.get }, scope).prepare([key1])).rejects.toThrow("cannot safely keep");
  const j = inviteBatchJournal(kv, scope);
  await expect(j.prepare(["secret@example.test"])).rejects.toThrow("verify");
  await expect(j.prepare([key1, key1])).rejects.toThrow("verify");
  expect(saved.size).toBe(0);
  const entry = need(await j.prepare([key1]), "journal entry");
  const [name] = [...saved.keys()];
  saved.set(need(name, "saved key"), { ...entry, entries: [{ ...entry.entries[0], token: "not permitted" }] });
  await expect(j.read()).rejects.toThrow("verify");
});
