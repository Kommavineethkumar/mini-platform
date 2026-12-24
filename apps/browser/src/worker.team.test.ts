// `browser.team.pages.v1`: what Mini's search and an agent are told of the team's pages, from the copy this device keeps.
import { describe, expect, it, vi } from "vitest";
import { collabScopeKey } from "@mini/types";
import { checkManifest } from "@mini/sdk/vite";
import manifest from "../manifest.json";
import { keepMe } from "./teamCopy";
import worker from "./worker";

const NOW = Date.now(), at = NOW - 60_000;
const asha = { id: "u_asha", name: "Asha" }, ben = { id: "u_ben", name: "Ben" };
const context = { account: "acc", org: "org", workspace: "ws" };
const scope = collabScopeKey("workspace", { account: "acc", orgId: "org", workspaceId: "ws" });
const base = `collab/v1/t/${scope}/team-pages`;

function device() {
  const kv = new Map<string, unknown>([[`${base}/meta`, { v: 1 }]]);
  let seq = 0;
  const hold = (id: string, value: unknown, by: string) => kv.set(`${base}/e/${id}`, { value, by, seq: ++seq, at });
  const cap = vi.fn(async (_c: string, op: string, args: Record<string, unknown> = {}): Promise<unknown> => {
    if (op === "set") { kv.set(args.key as string, args.value); return {}; }
    if (op === "getMany") return { values: Object.fromEntries((args.keys as string[]).filter((k) => kv.has(k)).map((k) => [k, kv.get(k)])) };
    if (op === "getPrefix") return { entries: [...kv].filter(([k]) => k.startsWith(args.prefix as string)).map(([key, value]) => ({ key, value })) };
    throw new Error(op);
  });
  return { kv, hold, cap, ask: (over: object = {}) => worker["browser.team.pages.v1"](undefined, { cap, context, ...over } as never) };
}
const page = (url: string, title: string, by: object, more: object = {}) => ({ v: 1, url, title, at, by, ...more });

describe("the team's pages, for Mini's search and an agent", () => {
  it("lists each page once with who, why, its groups and its short links, and the notes that still stand", async () => {
    const d = device();
    await keepMe(d.cap, scope, asha.id, "Harbour", NOW);
    d.hold("p:tides1", page("https://tides.example/", "Tide tables", ben, { why: "For Friday", needed: "2099-01-01" }), ben.id);
    d.hold("p:boats1", page("https://boats.example/", "Boats", asha), asha.id);
    d.hold("g:trip1", { v: 1, name: "Whale trip", at, by: ben }, ben.id);
    d.hold("t:trip1:page1", page("https://tides.example/", "Tides", ben), ben.id);
    d.hold("t:trip1:page2", page("https://lunch.example/", "Lunch", ben), ben.id);
    d.hold("l:tides", page("https://tides.example/", "Tides", asha), asha.id);
    d.hold("s:harbour1", { v: 1, site: "https://harbour.example", text: "Ask Asha for the code", at, by: ben }, ben.id);
    d.hold("s:harbour2", { v: 1, site: "https://old.example", text: "Closed today", at, until: at + 1, by: ben }, ben.id);
    // Written in somebody else's name, or taken away.
    d.hold("p:faked1", page("https://faked.example/", "Faked", asha), ben.id);
    d.kv.set(`${base}/e/p:gone1`, { tomb: true, by: ben.id, seq: 99, at });
    const out = await d.ask();
    expect(out.pages).toEqual(expect.arrayContaining([
      { url: "https://tides.example/", title: "Tide tables", sharedBy: "Ben", sharedAt: at, readingList: true, why: "For Friday", unread: true, neededBy: "2099-01-01", groups: ["Whale trip"], shortLinks: ["go/tides"] },
      { url: "https://boats.example/", title: "Boats", sharedBy: "you", sharedAt: at, readingList: true },
      { url: "https://lunch.example/", title: "Lunch", sharedBy: "Ben", sharedAt: at, groups: ["Whale trip"] },
    ]));
    expect(out).toMatchObject({ count: 3, place: "Harbour", readAt: NOW, siteNotes: [{ site: "harbour.example", note: "Ask Asha for the code", by: "Ben" }], untrusted: { source: "teammates" } });
    expect(out.summary).toBe("Harbour shares 3 pages and 1 site note. 1 on the reading list is new to the person.");
  });

  it("says nothing of a personal workspace, a list not opened here lately, or one that was closed to the person", async () => {
    const d = device();
    d.hold("p:tides1", page("https://tides.example/", "Tide tables", ben), ben.id);
    expect(await d.ask({ context: { workspace: "local" } })).toMatchObject({ pages: [], summary: expect.stringContaining("personal workspace") });
    expect(await d.ask()).toMatchObject({ pages: [], summary: expect.stringContaining("not opened on this computer lately") });
    await keepMe(d.cap, scope, asha.id, "Harbour", NOW - 31 * 86_400_000);
    expect((await d.ask()).pages).toEqual([]);
    await keepMe(d.cap, scope, asha.id, "Harbour", NOW);
    expect((await d.ask()).pages).toHaveLength(1);
    // Another workspace has its own.
    expect((await d.ask({ context: { ...context, workspace: "other" } })).pages).toEqual([]);
    d.kv.set(`${base}/access-removed`, true);
    expect((await d.ask()).pages).toEqual([]);
  });

  it("is a read-only action in the manifest", () => {
    expect(manifest.actions.find((a) => a.id === "browser.team.pages.v1")).toMatchObject({ sideEffect: "none", handler: "worker" });
    expect(checkManifest(manifest as never)).toEqual([]);
  });
});

describe("a page the team watches", () => {
  const actions = ["browser.team.watch.run.v1", "browser.team.watch.look.v1"] as const;
  const input = { url: "https://tides.example/" };
  it("is looked at for the Browser alone: no agent, person or other app sets a look off", async () => {
    for (const action of actions) for (const actor of [undefined, { kind: "agent", appId: "dev.mini.agent" }, { kind: "agent", appId: "dev.mini.browser" }, { kind: "user" }, { kind: "app", appId: "dev.mini.board" }]) {
      const cap = vi.fn();
      await expect(worker[action](input as never, { cap, context, actor } as never)).rejects.toMatchObject({ code: "forbidden" });
      expect(cap).not.toHaveBeenCalled();
    }
  });

  it("must be one the team can open", async () => {
    for (const url of [undefined, "file:///etc/hosts", "mini://newtab"]) {
      const cap = vi.fn();
      await expect(worker["browser.team.watch.look.v1"]({ url }, { cap, context, actor: { kind: "app", appId: "dev.mini.browser" } } as never)).rejects.toMatchObject({ code: "invalid_input" });
      expect(cap).not.toHaveBeenCalled();
    }
  });
});
