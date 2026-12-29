// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setAppCollabMode, resetCollab } from "./collabScope";
import { askShared, goneTaps, openShared, sharedAsked, sharedForgot, sharedGone, sharedInfoOf, sharedInfos, sharedRef, sharedSaid, sharedViews } from "./sharedItems";
import { apps, contexts, layout } from "./store";
import { parseAppMessage } from "./bridgeMsg";

const CANVAS = "dev.mini.canvas";
const team = { account: "acc", org: "org", workspace: "acc/ws" };
const tree = (active: object) => ({
  active, local: [{ id: "personal", name: "Personal" }],
  accounts: [{ id: "acc", user: { id: "u_me", name: "Ana" }, orgs: [{ id: "org", name: "Org", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role: "member", projects: [] }] }] }],
}) as never;
const board = { appId: CANVAS, viewId: "main", key: "launch", title: "Launch", bound: team as never };

beforeEach(() => {
  contexts.value = tree(team);
  layout.value = { mode: 1, items: [] };
  apps.value = [{ id: CANVAS, enabled: true, scope: { kind: "local" }, manifest: { id: CANVAS, name: "Canvas", capabilities: [], views: [{ id: "main", title: "Canvas", slots: ["pane"] }, { id: "save", title: "Save", slots: ["pane"], unlisted: true }] } }] as never;
});
afterEach(() => { for (const id of ["l", "r"]) sharedForgot(id); sharedInfos.value = new Map(); sharedAsked.value = null; resetCollab(); contexts.value = null; });

describe("what a view shows", () => {
  it("is kept with the team scope the view works in, until its document goes", () => {
    sharedSaid("l", board);
    expect(sharedViews.value.get("l")).toMatchObject({ itemId: "l", appId: CANVAS, key: "launch", title: "Launch", scope: { kind: "workspace", orgId: "org" } });
    sharedSaid("l", { ...board, title: "Launch plan" });
    expect(sharedViews.value.get("l")?.title).toBe("Launch plan");
    expect(sharedViews.value.get("l")).not.toHaveProperty("ownPresence");
    sharedSaid("l", { ...board, ownPresence: true });
    expect(sharedViews.value.get("l")?.ownPresence).toBe(true);
    // An app with a discussion of its own still says who is here; a later change of mind is heard.
    sharedSaid("l", { ...board, discussion: false });
    expect(sharedViews.value.get("l")).toMatchObject({ key: "launch", title: "Launch", discussion: false });
    sharedSaid("l", { ...board, discussion: "handOver" });
    expect(sharedViews.value.get("l")).toMatchObject({ discussion: "handOver" });
    sharedSaid("l", board);
    expect(sharedViews.value.get("l")).not.toHaveProperty("discussion");
    sharedForgot("l");
    expect(sharedViews.value.size).toBe(0);
  });
  it("is nobody's business in a personal workspace or a personal copy", () => {
    sharedSaid("l", { ...board, bound: { workspace: "personal" } as never });
    expect(sharedViews.value.size).toBe(0);
    sharedSaid("l", board);
    setAppCollabMode(CANVAS, "personal");
    expect(sharedViews.value.size).toBe(0);
    setAppCollabMode(CANVAS, "team");
    expect(sharedViews.value.size).toBe(1);
  });
});

describe("items that are taken back", () => {
  it("are those of the place the view is in, and with `under` of the whole workspace with its projects", () => {
    const seen: string[] = [], tap = (i: { appId: string; key: string; under?: true; scope: { kind: string } }) => { seen.push([i.scope.kind, i.appId, i.key, i.under ?? false].join(" ")); };
    goneTaps.add(tap);
    try {
      const t = tree(team) as { accounts: { orgs: { workspaces: { projects: object[] }[] }[] }[] };
      t.accounts[0]?.orgs[0]?.workspaces[0]?.projects.push({ id: "acc/p1", name: "Launch", role: "member" });
      contexts.value = t as never;
      const from = { appId: CANVAS, viewId: "main", bound: { ...team, project: "acc/p1" } as never };
      sharedGone({ ...from, key: "launch" });
      expect(seen.splice(0)).toEqual([`project ${CANVAS} launch false`]);
      sharedGone({ ...from, key: "record:" }, true);
      expect(seen.splice(0)).toEqual([`workspace ${CANVAS} record: true`, `project ${CANVAS} record: true`]);
      sharedGone({ ...from, bound: { workspace: "personal" } as never, key: "record:" }, true);
      expect(seen).toEqual([]);
    } finally { goneTaps.delete(tap); }
  });
});

describe("an app's ask", () => {
  it("counts only while there is something on offer for its item", () => {
    sharedSaid("l", board);
    askShared("l", "discuss");
    expect(sharedAsked.value).toBeNull();
    const view = sharedViews.value.get("l");
    if (!view) throw new Error("the view is not listed");
    sharedInfos.value = new Map([[sharedRef(view.scope.key, CANVAS, "launch"), { available: true, comments: 1, unread: 0, resolved: false }]]);
    expect(sharedInfoOf(view).comments).toBe(1);
    askShared("l", "handOver");
    expect(sharedAsked.value).toMatchObject({ act: "handOver", view: { key: "launch" } });
    // Somebody who may only look: what Mini names is open to them, the rest is not.
    sharedAsked.value = null;
    sharedInfos.value = new Map([[sharedRef(view.scope.key, CANVAS, "launch"), { available: false, comments: 0, unread: 0, resolved: false, asks: ["board", "remind"] }]]);
    askShared("l", "handOver"); askShared("l", "approve");
    expect(sharedAsked.value).toBeNull();
    askShared("l", "remind");
    expect(sharedAsked.value).toMatchObject({ act: "remind" });
  });
});

describe("an app that opens another app's item", () => {
  const win = {};
  const said = (data: object) => parseAppMessage({ data: { mini: 1, type: "shared.open", ...data }, source: win, origin: "null" } as never, win);
  it("may name the app, the key and the workspace, and nothing else is read", () => {
    expect(said({ app: CANVAS, key: "launch", view: "save", params: { path: "/etc" }, context: team })).toEqual({ type: "shared.open", app: CANVAS, key: "launch", context: team });
    expect(said({ app: CANVAS, key: "launch" })).toEqual({ type: "shared.open", app: CANVAS, key: "launch" });
  });
  it("is not heard with a bad key, one of Mini's own pages or a broken workspace", () => {
    for (const bad of [{ app: CANVAS }, { app: CANVAS, key: " x" }, { app: CANVAS, key: "a\nb" }, { app: "core", key: "launch" }, { key: "launch" }, { app: CANVAS, key: "launch", context: {} }]) expect(said(bad)).toBeNull();
  });
});

describe("opening a teammate's item", () => {
  it("hands the app the key and nothing else", () => {
    const id = openShared(CANVAS, "launch", "main");
    expect(layout.value.items.find((i) => i.id === id)).toMatchObject({ appId: CANVAS, viewId: "main", params: { sharedItem: "launch" } });
  });
  it("refuses a page of Mini, an app that is not here and a key that is not one", () => {
    for (const [app, key] of [["core", "launch"], ["dev.other", "launch"], [CANVAS, "a\nb"], [CANVAS, ""]] as const) expect(openShared(app, key)).toBeNull();
    expect(layout.value.items).toEqual([]);
  });
  it("opens a view the app lists when the one named is not", () => {
    for (const view of ["save", "nope"]) {
      layout.value = { mode: 1, items: [] };
      const id = openShared(CANVAS, "launch", view);
      expect(layout.value.items.find((i) => i.id === id)?.viewId).toBe("main");
    }
  });
});

describe("the messages", () => {
  const win = {};
  const read = (data: object) => parseAppMessage({ data: { mini: 1, ...data }, source: win, origin: "null" }, win, "http://127.0.0.1:7410");
  it("a change comes with words that can be shown, or none", () => {
    expect(read({ type: "shared.did", words: "  added 3\ntasks. ", params: { x: 1 } })).toEqual({ type: "shared.did", words: "added 3 tasks" });
    for (const words of [undefined, "", 4, { a: 1 }, "\u202e"]) expect(read({ type: "shared.did", words })).toEqual({ type: "shared.did" });
  });
  it("a change to something of the whole workspace says so, and only of an item it names", () => {
    const item = { key: "records", title: "Deals" };
    expect(read({ type: "shared.did", item, whole: true })).toEqual({ type: "shared.did", item, whole: true });
    expect(read({ type: "shared.did", item, whole: "yes" })).toEqual({ type: "shared.did", item });
    expect(read({ type: "shared.did", whole: true })).toEqual({ type: "shared.did" });
  });
  it("an item taken back comes as its key and nothing else", () => {
    expect(read({ type: "shared.gone", key: "b1", title: "Launch", app: "dev.mini.files" })).toEqual({ type: "shared.gone", key: "b1" });
    for (const key of [undefined, "", 4, "a\nb"]) expect(read({ type: "shared.gone", key })).toBeNull();
    expect(read({ type: "shared.gone", under: "record:", app: "dev.mini.files" })).toEqual({ type: "shared.gone", key: "record:", under: true });
    for (const under of [undefined, "", 4, "a\nb"]) expect(read({ type: "shared.gone", under })).toBeNull();
  });
  it("a change may name its item, clean or not at all", () => {
    expect(read({ type: "shared.did", words: "took it", item: { key: "b1", title: " Camera ", scope: "x" } })).toEqual({ type: "shared.did", words: "took it", item: { key: "b1", title: "Camera" } });
    for (const item of [null, "b1", {}, { key: "a\nb", title: "Camera" }, { key: "b1" }]) expect(read({ type: "shared.did", words: "took it", item })).toBeNull();
  });
  it("lets through a clean item, null and the two asks, and drops the rest", () => {
    expect(read({ type: "shared.show", item: { key: "b1", title: "Launch", params: { x: 1 } } })).toEqual({ type: "shared.show", item: { key: "b1", title: "Launch" } });
    expect(read({ type: "shared.show", item: { key: "b1", title: "Launch", ownPresence: true } })).toEqual({ type: "shared.show", item: { key: "b1", title: "Launch", ownPresence: true } });
    expect(read({ type: "shared.show", item: { key: "b1", title: "Launch", ownPresence: "yes" } })).toEqual({ type: "shared.show", item: { key: "b1", title: "Launch" } });
    expect(read({ type: "shared.show", item: { key: "b1", title: "Launch", discussion: false } })).toEqual({ type: "shared.show", item: { key: "b1", title: "Launch", discussion: false } });
    expect(read({ type: "shared.show", item: { key: "b1", title: "Launch", discussion: "handOver" } })).toEqual({ type: "shared.show", item: { key: "b1", title: "Launch", discussion: "handOver" } });
    expect(read({ type: "shared.show", item: { key: "b1", title: "Launch", discussion: "no" } })).toEqual({ type: "shared.show", item: { key: "b1", title: "Launch" } });
    expect(read({ type: "shared.show", item: null })).toEqual({ type: "shared.show", item: null });
    for (const item of [undefined, "b1", { key: "", title: "x" }, { key: "b1" }]) expect(read({ type: "shared.show", item })).toBeNull();
    expect(read({ type: "shared.ask", act: "discuss" })).toEqual({ type: "shared.ask", act: "discuss" });
    expect(read({ type: "shared.ask", act: "delete" })).toBeNull();
    // Whom to hand it to is one person by id and name, or nobody.
    expect(read({ type: "shared.ask", act: "handOver", to: { id: "usr_b", name: " Ben  Ode ", role: "owner" } })).toEqual({ type: "shared.ask", act: "handOver", to: { id: "usr_b", name: "Ben Ode" } });
    expect(read({ type: "shared.ask", act: "handOver", note: " Also yours\nnow:  Birch. " })).toEqual({ type: "shared.ask", act: "handOver", note: "Also yours now: Birch." });
    expect(read({ type: "shared.ask", act: "handOver", note: "n".repeat(900) })).toEqual({ type: "shared.ask", act: "handOver", note: "n".repeat(500) });
    for (const more of [{ note: 5 }, { note: "\u200b" }]) expect(read({ type: "shared.ask", act: "handOver", ...more })).toEqual({ type: "shared.ask", act: "handOver" });
    expect(read({ type: "shared.ask", act: "discuss", note: "Hi" })).toEqual({ type: "shared.ask", act: "discuss" });
    for (const to of ["usr_b", { id: "usr_b" }, { id: "", name: "Ben" }, { id: "usr_b", name: "\u200b" }]) expect(read({ type: "shared.ask", act: "handOver", to })).toEqual({ type: "shared.ask", act: "handOver" });
  });
});
