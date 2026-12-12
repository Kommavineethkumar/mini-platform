// Labs: Stain, what feeds the wash. The person's own address and their team workspace's members come from their own portal
// (read defensively, nothing in a personal workspace), and the addresses they allowed a clean send to are kept on this
// device per workspace (in the Agent's own host storage), capped, and can be forgotten.
import { describe, expect, it } from "vitest";
import {
  MAX_STAIN_MEMBERS, MAX_STAIN_SENT, STAIN_SENT_KEY, cleanStainSent, forgetStainSent, loadStainPeople, membersFrom, ownFromMe, rememberStainSent,
  stainAddress, stainPeopleKey, stainSentIn, type StainSentEntry,
} from "../src/ui/stainKnown";
import { KeptStainList } from "../src/ui/stainStorage";

function memStore() {
  const m = new Map<string, string>();
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

/** A stand-in for the Agent's host storage (`platform.store`), with a compare-and-swap. */
function fakeKv() {
  const m = new Map<string, unknown>();
  return {
    m,
    get: async (k: string) => structuredClone(m.get(k)),
    set: async (k: string, v: unknown) => { if (v === undefined) m.delete(k); else m.set(k, structuredClone(v)); },
    delete: async (k: string) => void m.delete(k),
    compareExchange: async (k: string, expected: unknown, next: unknown) => {
      if (JSON.stringify(m.get(k) ?? null) !== JSON.stringify(expected ?? null)) return false;
      if (next === undefined) m.delete(k);
      else m.set(k, structuredClone(next));
      return true;
    },
  };
}
const sentIn = (kv: ReturnType<typeof fakeKv> | undefined, local?: ReturnType<typeof memStore>) => new KeptStainList<StainSentEntry>({ key: STAIN_SENT_KEY, clean: cleanStainSent, kv, local });

describe("people from the person's own portal (Labs: Stain)", () => {
  it("reads only in a team workspace", () => {
    expect(stainPeopleKey(undefined)).toBeUndefined();
    expect(stainPeopleKey({ workspace: "personal" })).toBeUndefined();
    expect(stainPeopleKey({ account: "acc", workspace: "local:abc" })).toBeUndefined();
    expect(stainPeopleKey({ account: "acc", org: "o1", workspace: "acc/o1/ws1" })).toBe("acc\nws1");
  });

  it("takes the person's own address and the members, defensively", () => {
    expect(ownFromMe({ user: { id: "u1", email: " Me@Acme.Example " } })).toEqual(["me@acme.example"]);
    expect(ownFromMe({ user: { email: "not an address" } })).toEqual([]);
    expect(ownFromMe(null)).toEqual([]);
    const members = membersFrom({ members: [
      { userId: "u1", email: "me@acme.example", name: "Me" },
      { userId: "u2", email: "Priya@Acme.example", name: "  Priya \n Shah " },
      { userId: "u3", email: "priya@acme.example", name: "Again" },
      { userId: "u4", email: "broken", name: "Bad" },
      { userId: "u5", name: "No address" },
      "junk",
    ] }, ["me@acme.example"]);
    expect(members).toEqual([{ name: "Priya Shah", address: "priya@acme.example" }]);
    expect(membersFrom({ members: Array.from({ length: MAX_STAIN_MEMBERS + 20 }, (_, i) => ({ email: `m${i}@acme.example`, name: `M${i}` })) }, [])).toHaveLength(MAX_STAIN_MEMBERS);
    expect(membersFrom(undefined, [])).toEqual([]);
    expect(stainAddress("a@b.example")).toBe("a@b.example");
    expect(stainAddress(`${"a".repeat(260)}@b.example`)).toBeUndefined();
  });

  it("reads /me and the workspace's members through the portal, and a failed read gives an empty part", async () => {
    const asked: string[] = [];
    const portal = {
      request: async <T,>(account: string, method: string, path: string): Promise<T> => {
        asked.push(`${account} ${method} ${path}`);
        if (path === "/me") return { user: { email: "me@acme.example" } } as T;
        throw new Error("forbidden");
      },
    };
    expect(await loadStainPeople({ context: { account: "acc", workspace: "acc/o1/ws 1" }, portal })).toEqual({ key: "acc\nws 1", own: ["me@acme.example"], members: [] });
    expect(asked).toEqual(["acc GET /me", "acc GET /workspaces/ws%201/members"]);
    asked.length = 0;
    expect(await loadStainPeople({ context: { workspace: "personal" }, portal })).toBeUndefined();
    expect(await loadStainPeople({ context: { account: "acc", workspace: "ws1" } })).toBeUndefined();
    expect(asked).toEqual([]);
  });
});

describe("clean sends kept on this device (Labs: Stain)", () => {
  it("keeps new addresses per workspace and does not write again for one already kept", async () => {
    const kv = fakeKv();
    const sent = sentIn(kv);
    let list = rememberStainSent([], ["Ana@Ours.example", "bad", "ana@ours.example"], "ws1", 10)!;
    expect(list).toEqual([{ address: "ana@ours.example", workspace: "ws1", at: 10 }]);
    sent.update((l) => rememberStainSent(l, ["Ana@Ours.example"], "ws1", 10) ?? l);
    await sent.settled();
    // a reload reads it back
    const again = sentIn(kv);
    await again.load();
    expect(again.list).toEqual(list);
    expect(rememberStainSent(list, ["ana@ours.example"], "ws1", 20)).toBeUndefined();
    expect(rememberStainSent(list, [], "ws1", 20)).toBeUndefined();
    expect(rememberStainSent(list, ["x@ours.example"], undefined, 20)).toBeUndefined();
    list = rememberStainSent(list, ["ana@ours.example", "bo@ours.example"], "ws2", 30)!;
    expect(stainSentIn(list, "ws1").map((e) => e.address)).toEqual(["ana@ours.example"]);
    expect(stainSentIn(list, "ws2").map((e) => e.address).sort()).toEqual(["ana@ours.example", "bo@ours.example"]);
    expect(stainSentIn(list, undefined)).toEqual([]);
  });

  it("is capped, oldest first out, and drops anything malformed", async () => {
    let list = rememberStainSent([], Array.from({ length: MAX_STAIN_SENT + 7 }, (_, i) => `a${i}@ours.example`), "ws1", 1)!;
    expect(list).toHaveLength(MAX_STAIN_SENT);
    list = rememberStainSent(list, ["new@ours.example"], "ws1", 2)!;
    expect(list).toHaveLength(MAX_STAIN_SENT);
    expect(list.at(-1)).toEqual({ address: "new@ours.example", workspace: "ws1", at: 2 });
    const local = memStore();
    local.setItem(STAIN_SENT_KEY, "{not json");
    const fromLocal = sentIn(undefined, local);
    await fromLocal.load();
    expect(fromLocal.list).toEqual([]);
    // an edited list in host storage: past the cap, a bad address, no workspace
    const kv = fakeKv();
    kv.m.set(STAIN_SENT_KEY, [...Array.from({ length: MAX_STAIN_SENT + 3 }, (_, i) => ({ address: `b${i}@ours.example`, workspace: "ws1", at: i })), { address: "not an address", workspace: "ws1", at: 999 }, { address: "c@ours.example", at: 999 }]);
    const edited = sentIn(kv);
    await edited.load();
    expect(edited.list).toHaveLength(MAX_STAIN_SENT);
    expect(edited.list.every((e) => e.workspace === "ws1" && /^b\d+@ours\.example$/.test(e.address))).toBe(true);
    expect(cleanStainSent([{ address: "ok@ours.example", workspace: "w", at: 5 }, { address: "ok@ours.example", workspace: "w", at: 9 }, { address: "x", workspace: "w" }, { address: "y@ours.example" }, 7]))
      .toEqual([{ address: "ok@ours.example", workspace: "w", at: 9 }]);
  });

  it("forgets one address, or all of a workspace's, and leaves other workspaces alone", async () => {
    const kv = fakeKv();
    const sent = sentIn(kv);
    sent.update((l) => rememberStainSent(l, ["a@ours.example", "b@ours.example"], "ws1", 1) ?? l);
    sent.update((l) => rememberStainSent(l, ["a@ours.example"], "ws2", 2) ?? l);
    sent.update((l) => forgetStainSent(l, "ws1", "A@ours.example"));
    expect(sent.list.map((e) => `${e.workspace} ${e.address}`)).toEqual(["ws1 b@ours.example", "ws2 a@ours.example"]);
    sent.update((l) => forgetStainSent(l, "ws1"));
    expect(sent.list).toEqual([{ address: "a@ours.example", workspace: "ws2", at: 2 }]);
    await sent.settled();
    expect(kv.m.get(STAIN_SENT_KEY)).toEqual(sent.list);
    sent.update((l) => forgetStainSent(l, "ws2"));
    await sent.settled();
    expect(kv.m.has(STAIN_SENT_KEY)).toBe(false);
  });

  it("moves a list from localStorage once, and two views adding at once keep both addresses", async () => {
    const kv = fakeKv();
    const local = memStore();
    local.setItem(STAIN_SENT_KEY, JSON.stringify([{ address: "Ana@Ours.example", workspace: "ws1", at: 5 }, { address: "nope", workspace: "ws1", at: 6 }]));
    const a = sentIn(kv, local);
    const b = sentIn(kv, local);
    await Promise.all([a.load(), b.load()]);
    expect(kv.m.get(STAIN_SENT_KEY)).toEqual([{ address: "ana@ours.example", workspace: "ws1", at: 5 }]);
    expect(local.m.has(STAIN_SENT_KEY)).toBe(false);
    a.update((l) => rememberStainSent(l, ["bo@ours.example"], "ws1", 10) ?? l);
    b.update((l) => rememberStainSent(l, ["cy@ours.example"], "ws1", 11) ?? l);
    await Promise.all([a.settled(), b.settled()]);
    expect(cleanStainSent(kv.m.get(STAIN_SENT_KEY)).map((e) => e.address)).toEqual(["ana@ours.example", "bo@ours.example", "cy@ours.example"]);
  });
});
