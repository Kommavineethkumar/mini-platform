import { expect, it } from "vitest";
import { beginDraftPreparation, discardDraftPreparation, holdPreparedDraftSend, readDraftPreparation, makePacketDraft, readPacketDraft, readPacketDraftSendHold, releasePacketDraftSend,
  replacePacketDraft, reservePacketDraftSend, resolvePacketDraft, type PacketDraftScope } from "./packetDraftJournal";
import { readPacketSend } from "./packetSendJournal";

function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}
import { isDeepStrictEqual } from "node:util";

const scope: PacketDraftScope = {
  account: "acct", workspace: "acct/ws", author: "alice", projectId: "engineering",
  base: { packetId: "packet", snapshotId: "snapshot_a", revision: 1 },
};
const a = { url: "https://docs.example.org/release", note: "Test the rollback", title: "Rendered title", excerpt: "not for disk" };
const b = { url: "https://news.example.org/source", note: "Ask Sam" };
function store() {
  const rows = new Map<string, unknown>();
  const id = (key: string, workspace: string) => JSON.stringify([workspace,key]);
  return {
    rows,
    async get<T>(key: string, workspace = "") { return structuredClone(rows.get(id(key,workspace))) as T | undefined; },
    async compareExchange(key: string, expected: unknown, next: unknown, workspace = "") {
      const k = id(key, workspace);
      if (JSON.stringify(rows.get(k)) !== JSON.stringify(expected)) return false;
      if (next === undefined) rows.delete(k); else rows.set(k, structuredClone(next));
      return true;
    },
  };
}

it("stores only ordered private notes and salted page fingerprints, not the original URL or captured content", async () => {
  const kv = store();
  const draft = await makePacketDraft(scope, "Draft", [a, b]);
  expect(await replacePacketDraft(kv, scope, undefined, draft)).toBe(true);
  const raw = JSON.stringify([...kv.rows.values()]);
  for (const excluded of [a.url, b.url, a.title, a.excerpt]) expect(raw).not.toContain(excluded);
  expect(await readPacketDraft(kv, scope)).toEqual(draft);
  expect(await resolvePacketDraft(scope, draft, [b, a])).toEqual([{ page: a, note: a.note }, { page: b, note: b.note }]);
  expect((await makePacketDraft(scope, "Draft", [a])).pages[0]?.fingerprint).not.toBe(draft.pages[0]?.fingerprint);
});

it("keeps different accounts, humans, workspaces, projects and base revisions isolated", async () => {
  const kv = store();
  const draft = await makePacketDraft(scope, "Alice", [a]);
  await replacePacketDraft(kv, scope, undefined, draft);
  for (const other of [
    { ...scope, author: "bob" }, { ...scope, workspace: "acct/other" }, { ...scope, account: "other" },
    { ...scope, projectId: "design" }, { ...scope, base: null },
    { ...scope, base: { packetId: "packet", snapshotId: "snapshot_b", revision: 2 } },
  ]) {
    expect(await readPacketDraft(kv, other)).toBeUndefined();
    await expect(replacePacketDraft(kv, other, undefined, draft)).rejects.toThrow("could not verify");
  }
});

it("does not silently move notes to a changed, private or ambiguous page", async () => {
  const draft = await makePacketDraft(scope, "Draft", [a, b]);
  const candidates = [
    { ...a, url: `${a.url}/new` }, { ...a, private: true }, b, { ...b, note: "different candidate" },
  ];
  expect(await resolvePacketDraft(scope, draft, candidates)).toEqual([{page:null,note:a.note},{page:null,note:b.note}]);
});

it("refuses private addresses and recognizable credentials rather than storing partial draft data", async () => {
  for (const candidate of [
    { ...a, private: true }, { ...a, url: "https://service.internal/docs" }, { ...a, url: "https://localhost./secret" },
    { ...a, url: "https://127.0.0.1/notes" }, { ...a, url: "https://example.org/?token=secret" },
    { ...a, url: "file:///private.txt" }, { ...a, note: "token=abcde12345" },
    { ...a, note: "https://intranet.local/secret" },
  ]) await expect(makePacketDraft(scope, "Draft", [candidate])).rejects.toThrow();
  await expect(makePacketDraft(scope, "api_key=abcde12345", [a])).rejects.toThrow();
});

it("refuses stale save and discard without changing a parallel view's newer draft", async () => {
  const kv = store();
  const first = await makePacketDraft(scope, "First", [a]);
  const second = await makePacketDraft(scope, "Second", [b]);
  expect(await replacePacketDraft(kv, scope, undefined, first)).toBe(true);
  expect(await replacePacketDraft(kv, scope, undefined, second)).toBe(false);
  expect(await replacePacketDraft(kv, scope, first, second)).toBe(true);
  expect(await replacePacketDraft(kv, scope, first, undefined)).toBe(false);
  expect(await readPacketDraft(kv, scope)).toEqual(second);
  expect(await replacePacketDraft(kv, scope, second, undefined)).toBe(true);
  expect(await readPacketDraft(kv, scope)).toBeUndefined();
});

it("keeps keys below the host limit even with maximal supported identifiers", async () => {
  const long = "x".repeat(160);
  const next = { account: long, workspace: "y".repeat(240), author: long, projectId: long,
    base: { packetId: long, snapshotId: long, revision: 42 } };
  const kv = store();
  const draft = await makePacketDraft(next, "Draft", [a]);
  expect(await replacePacketDraft(kv, next, undefined, draft)).toBe(true);
  const keyed = JSON.parse(need([...kv.rows.keys()][0], "stored row key"))[1];
  expect(keyed.length).toBeLessThan(512);
  expect(await readPacketDraft(kv, next)).toEqual(draft);
});


function atomicStore() {
  const kv = store();
  type Wrapper = { present: false } | { present: true; value: unknown };
  type Batch = { expectedWorkspace: string; checks: Record<string, Wrapper>; entries: Record<string, unknown>; deleteKeys: string[] };
  const calls: Batch[] = [];
  return { kv, calls, async cap<T>(cap: string, operation: string, args: unknown) {
    const batch = args as Batch;
    expect([cap, operation, batch.expectedWorkspace]).toEqual(["storage.kv", "compareExchangeMany", scope.workspace]);
    calls.push(structuredClone(batch));
    const key = (k: string) => JSON.stringify([batch.expectedWorkspace, k]);
    const swapped = Object.entries(batch.checks).every(([k, expected]) => expected.present
      ? kv.rows.has(key(k)) && isDeepStrictEqual(kv.rows.get(key(k)), expected.value) : !kv.rows.has(key(k)));
    if (swapped) {
      for (const [k, value] of Object.entries(batch.entries)) kv.rows.set(key(k), structuredClone(value));
      for (const k of batch.deleteKeys) kv.rows.delete(key(k));
    }
    return { swapped } as T;
  } };
}

const draftScope = { ...scope, base: null };
const address = { projectId: scope.projectId, packetId: "fixture-packet-111", submissionId: "fixture-submission-111", baseRevision: 0 };
const otherAddress = { ...address, submissionId: "other-submission-111" };

it("atomically reserves one pending address without removing or copying the only private notes", async () => {
  const host = atomicStore();
  const draft = await makePacketDraft(draftScope, "Draft", [a, b]);
  await replacePacketDraft(host.kv, draftScope, undefined, draft);
  const attempts = await Promise.all([
    reservePacketDraftSend(host, draftScope, draft, address), reservePacketDraftSend(host, draftScope, draft, otherAddress),
  ]);
  expect(attempts.filter(Boolean)).toHaveLength(1);
  const pending = need(await readPacketSend(host.kv, draftScope), "pending packet send");
  expect(pending).toEqual(attempts[0] ? address : otherAddress);
  expect(await readPacketDraftSendHold(host.kv, draftScope, pending)).toMatchObject({ scope: draftScope, digest: expect.stringMatching(/^[a-f0-9]{64}$/) });
  expect(await readPacketDraftSendHold(host.kv, { ...draftScope, author: "bob" }, pending)).toBeUndefined();
  expect(JSON.stringify(need(host.calls[0], "first store call").entries)).not.toContain(a.note);
  expect(await readPacketDraft(host.kv, draftScope)).toEqual(draft);
  expect(await releasePacketDraftSend(host, draftScope, pending, "not-posted")).toBe(true);
  expect(await readPacketSend(host.kv, draftScope)).toBeUndefined();
  expect(await readPacketDraft(host.kv, draftScope)).toEqual(draft);
});

it("blocks stale reservation and preserves a newer private save when finishing the earlier send", async () => {
  const host = atomicStore();
  const old = await makePacketDraft(draftScope, "Old", [a]);
  const newer = await makePacketDraft(draftScope, "New", [b]);
  await replacePacketDraft(host.kv, draftScope, undefined, old);
  await replacePacketDraft(host.kv, draftScope, old, newer);
  expect(await reservePacketDraftSend(host, draftScope, old, address)).toBe(false);
  expect(await readPacketSend(host.kv, draftScope)).toBeUndefined();
  expect(await reservePacketDraftSend(host, draftScope, newer, address)).toBe(true);
  expect(await releasePacketDraftSend(host, draftScope, otherAddress, "confirmed")).toBe(false);
  expect(await releasePacketDraftSend(host, { ...draftScope, author: "bob" }, address, "confirmed")).toBe(false);
  const successor = await makePacketDraft(draftScope, "Successor", [a, b]);
  await replacePacketDraft(host.kv, draftScope, newer, successor);
  expect(await releasePacketDraftSend(host, draftScope, address, "confirmed")).toBe(true);
  expect(await readPacketSend(host.kv, draftScope)).toBeUndefined();
  expect(await readPacketDraft(host.kv, draftScope)).toEqual(successor);
});

it("only confirmed exact releases consume that draft, and an unsupported response never falls back", async () => {
  const host = atomicStore();
  const draft = await makePacketDraft(draftScope, "Draft", [a]);
  await replacePacketDraft(host.kv, draftScope, undefined, draft);
  let calls = 0;
  const unsupported = { kv: host.kv, cap: async <T>() => { calls++; return {} as T; } };
  await expect(reservePacketDraftSend(unsupported, draftScope, draft, address)).rejects.toThrow("could not safely");
  await expect(reservePacketDraftSend(host, draftScope, draft, { ...address, baseRevision: 1 })).rejects.toThrow("could not verify");
  expect(calls).toBe(1);
  expect(host.calls).toHaveLength(0);
  expect(await readPacketDraft(host.kv, draftScope)).toEqual(draft);
  expect(await readPacketSend(host.kv, draftScope)).toBeUndefined();
  expect(await reservePacketDraftSend(host, draftScope, draft, address)).toBe(true);
  expect(await releasePacketDraftSend(host, draftScope, address, "confirmed")).toBe(true);
  expect(await readPacketDraft(host.kv, draftScope)).toBeUndefined();
  expect(await readPacketSend(host.kv, draftScope)).toBeUndefined();
  expect(await readPacketDraftSendHold(host.kv, draftScope, address)).toBeUndefined();
});

it("journals the exact preparation without payload, supports one promotion, and never erases the draft", async () => {
  const host = atomicStore();
  const fresh = { ...scope, base: null };
  const draft = await makePacketDraft(fresh, "Original private title", [a]);
  const request = { projectId: fresh.projectId, packetId: "browser-packet-uuid-a", baseRevision: 0, prepareKey: "first-prepare-identity" };
  const address = { projectId: request.projectId, packetId: request.packetId, baseRevision: 0, submissionId: "r1.portal-prepared-content" };
  const receipt = { address, prepareKey: request.prepareKey, expiresAt: 900 };
  expect(await replacePacketDraft(host.kv, fresh, undefined, draft)).toBe(true);
  const marker = need(await beginDraftPreparation(host, fresh, draft, request), "draft preparation marker");
  expect(marker).toEqual({ scope: fresh, request, digest: expect.stringMatching(/^[a-f0-9]{64}$/) });
  expect(JSON.stringify(marker)).not.toMatch(/Original private title|rollback|https:|excerpt/);
  expect(await readDraftPreparation(host.kv, { ...fresh, author: "bob" })).toBeUndefined();
  expect(await readDraftPreparation(host.kv, fresh)).toEqual(marker);
  expect(host.calls.at(-1)).toMatchObject({
    packetCheckFact: { author: fresh.author, project: fresh.projectId, pending: true, stage: "preparation" },
  });
  expect(await readPacketSend(host.kv, fresh)).toBeUndefined();
  expect(await beginDraftPreparation(host, fresh, draft, { ...request, prepareKey: "second-prepare-identity" })).toBeUndefined();
  expect(await reservePacketDraftSend(host, fresh, draft, address)).toBe(false);
  expect(await holdPreparedDraftSend(host, fresh, marker, draft, { ...receipt, prepareKey: "another-prepare-identity" })).toBe(false);
  expect(await holdPreparedDraftSend(host, fresh, marker, draft, receipt)).toBe(true);
  expect(host.calls.at(-1)).toMatchObject({
    packetCheckFact: { author: fresh.author, project: fresh.projectId, pending: true },
  });
  expect(host.calls.at(-1)).not.toHaveProperty("packetCheckFact.stage");
  expect(await readDraftPreparation(host.kv, fresh)).toBeUndefined();
  expect(await readPacketSend(host.kv, fresh)).toEqual(address);
  expect(await holdPreparedDraftSend(host, fresh, marker, draft, receipt)).toBe(false);
  expect(await discardDraftPreparation(host, fresh, marker)).toBe(false);
  expect(await readPacketDraft(host.kv, fresh)).toEqual(draft);
});

it("preserves newer notes and rejects a late prepare reply after explicit discard", async () => {
  const host = atomicStore();
  const fresh = { ...scope, base: null };
  const first = await makePacketDraft(fresh, "First", [a]);
  const newest = await makePacketDraft(fresh, "Newer private notes", [b]);
  const request = { projectId: fresh.projectId, packetId: "browser-packet-uuid-b", baseRevision: 0, prepareKey: "third-prepare-identity" };
  const receipt = { address: { projectId: request.projectId, packetId: request.packetId, baseRevision: 0,
    submissionId: "r1.late-prepare-response" }, prepareKey: request.prepareKey, expiresAt: 900 };
  expect(await replacePacketDraft(host.kv, fresh, undefined, first)).toBe(true);
  const marker = need(await beginDraftPreparation(host, fresh, first, request), "draft preparation marker");
  expect(await replacePacketDraft(host.kv, fresh, first, newest)).toBe(true);
  expect(await holdPreparedDraftSend(host, fresh, marker, first, receipt)).toBe(false);
  expect(await holdPreparedDraftSend(host, fresh, marker, newest, receipt)).toBe(false);
  expect(await discardDraftPreparation(host, { ...fresh, author: "bob" }, marker)).toBe(false);
  expect(await readDraftPreparation(host.kv, fresh)).toEqual(marker);
  expect(await discardDraftPreparation(host, fresh, marker)).toBe(true);
  expect(host.calls.at(-1)).toMatchObject({
    packetCheckFact: { author: fresh.author, project: fresh.projectId, pending: false, stage: "preparation" },
  });
  expect(await holdPreparedDraftSend(host, fresh, marker, first, receipt)).toBe(false);
  expect(await readPacketSend(host.kv, fresh)).toBeUndefined();
  expect(await readPacketDraft(host.kv, fresh)).toEqual(newest);
});
