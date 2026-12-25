// `browser.team.pages.v1`: what Mini's search and an agent are told of the team's pages, from the copy this device keeps.
import { describe, expect, it, vi } from "vitest";
import { collabScopeKey } from "@mini/types";
import { checkWidgetData } from "@mini/sdk";
import { checkManifest } from "@mini/sdk/vite";
import { redactWidgetOutput } from "@mini/types/redaction";
import manifest from "../manifest.json";
import type { TeamAnswer } from "./core/teamAnswer";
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
  return { kv, hold, cap, widget: (over: object = {}) => worker["browser.widget.team.v1"](undefined, { cap, context, ...over } as never), ask: (over: object = {}) => worker["browser.team.pages.v1"](undefined, { cap, context, ...over } as never) as Promise<TeamAnswer> };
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

describe("the Team pages widget", () => {
  const day = (n: number) => { const d = new Date(NOW + n * 86_400_000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const shown = (d: unknown) => { expect(checkWidgetData(d)).toBeNull(); return d as Record<string, any>; };

  it("lists what the person has not read, what is needed by a day first, as of when the list was last read here", async () => {
    const d = device();
    await keepMe(d.cap, scope, asha.id, "Harbour", at);
    d.hold("p:boats1", page("https://boats.example/", "Boats", ben, { why: "The green one" }), ben.id);
    d.hold("p:tides1", page("https://tides.example/", "Tide tables", ben, { needed: day(1), at: at - 5000 }), ben.id);
    d.hold("p:today1", page("https://today.example/", "", ben, { needed: day(0), at: at - 9000 }), ben.id);
    d.hold("p:mine01", page("https://mine.example/", "Mine", asha), asha.id);
    const w = shown(await d.widget());
    expect(w).toMatchObject({ kind: "list", title: "Team pages", value: 3, subtitle: "pages to read", updatedAt: at, glance: { text: "3 to read" }, footer: { open: { params: { team: "pages" } } } });
    expect(w.items.map((i: any) => [i.title, i.subtitle, i.tint])).toEqual([["today.example", "Needed today · Ben", "warn"], ["Tide tables", "Needed by tomorrow · Ben", undefined], ["Boats", "Ben · The green one", undefined]]);
    expect(w.items[1].open.params).toEqual({ url: "https://tides.example/" });
    // While presenting, it keeps the number only.
    const hidden = JSON.stringify(redactWidgetOutput(w as never, "private", { surface: "dashboard", presenting: true }));
    for (const x of ["Tide", "Ben", "green", "tides.example"]) expect(hidden).not.toContain(x);
  });

  it("holds six rows of any length, and says so when all is read, nobody shared, or there is no list here", async () => {
    const d = device();
    expect(shown(await d.widget({ context: { workspace: "local" } })).empty.text).toBe("Pages a team shares show up here, in a team’s workspace.");
    expect(shown(await d.widget()).empty.text).toBe("Open the Browser here once to see what the team shares.");
    await keepMe(d.cap, scope, asha.id, "Harbour", NOW);
    expect(shown(await d.widget()).empty.text).toBe("Nobody in Harbour has shared a page yet.");
    for (let i = 0; i < 9; i++) d.hold(`p:page0${i}`, page(`https://p${i}.example/`, "t".repeat(200), ben, { why: "w".repeat(200) }), ben.id);
    const w = shown(await d.widget());
    expect(w.items).toHaveLength(6);
    expect(w.value).toBe(9);
    d.hold(`r:${asha.id}`, { v: 1, by: asha, read: Array.from({ length: 9 }, (_, i) => `p:page0${i}`) }, asha.id);
    expect(shown(await d.widget())).toMatchObject({ kind: "empty", empty: { text: "You have read every page the team shared." }, glance: { text: "All read" } });
  });
});
