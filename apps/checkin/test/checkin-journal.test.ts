import { expect, it, vi } from "vitest";
import type { Kv } from "@mini/sdk";
import { checkinJournal } from "../src/checkinJournal";
import type { CheckinPayload } from "../src/checkinReceipt";

const scope = { account: "account1", org: "org1", workspace: "portal/workspace1", project: "project1", author: "author1" };
const original = "fixture-checkin-0001", newer = "fixture-checkin-0002";
const draft: CheckinPayload = { health: "on_track", body: "Private reviewed check-in" };
function device() {
  const data = new Map<string, unknown>();
  let current = scope.workspace;
  const get = vi.fn(async (key: string, ws?: string) => {
    if (ws !== current) throw new Error("Workspace changed");
    return structuredClone(data.get(key));
  }) as Kv["get"];
  const compareExchange = vi.fn(async (key: string, expected: unknown, replacement: unknown, ws?: string) => {
    if (ws !== current) throw new Error("Workspace changed");
    if (JSON.stringify(data.get(key)) !== JSON.stringify(expected)) return false;
    if (replacement === undefined) data.delete(key);
    else data.set(key, structuredClone(replacement));
    return true;
  });
  return { data, get, compareExchange, changeWorkspace: (ws: string) => { current = ws; } };
}

it("reserves one reviewed payload before posting and reopens it without another write", async () => {
  const kv = device();
  const first = checkinJournal(kv, scope), second = checkinJournal(kv, scope);
  const results = await Promise.all([first.hold(original, draft), second.hold(newer, draft)]);
  const winner = results.find(Boolean)!;
  expect(results.filter(Boolean)).toHaveLength(1);
  const writes = kv.compareExchange.mock.calls.length;
  expect(await checkinJournal(kv, scope).read()).toEqual(winner);
  expect(kv.compareExchange).toHaveBeenCalledTimes(writes);
  expect(winner.payload).toEqual(draft);
});

it("keeps an old confirmation from clearing a replacement", async () => {
  const kv = device(), journal = checkinJournal(kv, scope);
  const old = (await journal.hold(original, draft))!;
  expect(await journal.clear(old)).toBe(true);
  const next = await journal.hold(newer, { ...draft, body: "New private draft" });
  expect(await journal.clear(old)).toBe(false);
  expect(await journal.read()).toEqual(next);
});

it("isolates account, person, organisation, workspace and exact project", async () => {
  const kv = device(), journal = checkinJournal(kv, scope);
  const held = (await journal.hold(original, draft))!;
  for (const k of ["account", "author", "org", "project"] as const) {
    const other = checkinJournal(kv, { ...scope, [k]: "other" });
    expect(await other.read()).toBeUndefined();
    await expect(other.clear(held)).rejects.toThrow("could not verify");
  }
  kv.changeWorkspace("other");
  expect(await checkinJournal(kv, { ...scope, workspace: "other" }).read()).toBeUndefined();
  await expect(journal.read()).rejects.toThrow("Workspace changed");
  await expect(journal.clear(held)).rejects.toThrow("Workspace changed");
});

it("does not authorize a write if guarded storage is unavailable or records are malformed", async () => {
  const kv = device();
  await expect(checkinJournal({ get: kv.get }, scope).hold(original, draft)).rejects.toThrow("cannot safely save");
  const journal = checkinJournal(kv, scope);
  await journal.hold(original, draft);
  const key = kv.data.keys().next().value!;
  kv.data.set(key, { v: 1, operation: original });
  await expect(journal.read()).rejects.toThrow("could not verify");
  expect(await journal.hold(newer, draft)).toBeUndefined();
});
