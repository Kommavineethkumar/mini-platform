// Records of the person's own apps in the launcher's search (appSources.ts): which apps are asked, what is taken of an answer, and
// that a slow or broken one holds up nothing.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ActionInfo, InvokeRequest, InvokeResponse } from "@mini/types";
import { hitsFromOwnApp, OWN_APPS_MAX, OWN_ROWS, OWN_WAIT_MS, ownSources, type OwnApp } from "./appSources";
import { checkHit, hitTarget, searchWorkspace } from "./crossSearch";
import { openedOf } from "./openedLately";

const manifest = (id: string, more: object = {}) => ({
  name: "Shop", views: [{ id: "main" }, { id: "side" }], actions: [{ id: `${id}.find.v1`, sideEffect: "none" }, { id: `${id}.add.v1`, sideEffect: "local" }], launcher: { search: `${id}.find.v1` }, ...more,
});
const app = (id: string, more: object = {}, own: object = {}): OwnApp => ({ id, enabled: true, source: "file", manifest: manifest(id, own), ...more });
const act = (id: string, appId: string, sideEffect = "none") => ({ id, appId, appName: "Shop", title: id, sideEffect, input: {} }) as unknown as ActionInfo;
const asked = (apps: OwnApp[], actions = apps.flatMap((a) => [act(`${a.id}.find.v1`, a.id), act(`${a.id}.add.v1`, a.id, "local")])) => ownSources(apps, actions).map((s) => s.action.id);
const row = (id: string, title: string, more: object = {}) => ({ id, title, actions: [{ do: "open", title: "Open", view: "main", params: { table: "customers", record: id } }], ...more });
const list = (...items: object[]) => ({ screen: "list", items });
const ok = (output: unknown): InvokeResponse => ({ status: "ok", output, invocation: "i" });

afterEach(() => vi.useRealTimers());

describe("which apps are asked", () => {
  it("only those the person put in as a file or is developing, that are on and name a read-only action of their own", () => {
    expect(asked([app("a"), app("b", { source: "dev" }), app("c", { source: "local" }), app("d", { source: "portal:x" }), app("e", { source: undefined }), app("f", { enabled: false })])).toEqual(["a.find.v1", "b.find.v1"]);
    expect(asked([app("a", {}, { launcher: { search: "a.add.v1" } }), app("b", {}, { launcher: { search: "notes.search.v1" } }), app("c", {}, { launcher: {} }), app("d", {}, { launcher: undefined })])).toEqual([]);
    // The host lists the action as its own, or not at all.
    expect(asked([app("a")], [act("a.find.v1", "z")])).toEqual([]);
    expect(asked([app("a")], [act("a.find.v1", "a", "external")])).toEqual([]);
  });
  it("at most a few, however many there are", () => {
    expect(asked(Array.from({ length: 20 }, (_, i) => app(`a${i}`)))).toHaveLength(OWN_APPS_MAX);
  });
});

describe("what is taken of an answer", () => {
  const source = ownSources([app("a")], [act("a.find.v1", "a")])[0]!;
  it("rows that open something in the app's main view, with where they are from and what stands beside them", () => {
    const [h] = hitsFromOwnApp({ screen: "list", sections: [{ title: "Customers", items: [row("c1", "Bo Lind", { subtitle: "Malmö", detail: { facts: [{ label: "City", value: "Malmö" }] } })] }] }, source);
    expect(h).toEqual({ id: "record:a:c1", kind: "record", title: "Bo Lind", sub: "Shop · Malmö", appId: "a", ref: "c1", params: { table: "customers", record: "c1" }, detail: { facts: [{ label: "City", value: "Malmö" }] } });
    expect(hitTarget(h!, () => true)).toEqual({ appId: "a", params: { table: "customers", record: "c1" } });
  });
  it("nothing that runs, that opens another view, or that is no list", () => {
    expect(hitsFromOwnApp(list(
      { id: "add", title: "Add", actions: [{ do: "form", title: "Add", action: "a.add.v1" }] }, { id: "none", title: "No action" },
      { id: "side", title: "Side", actions: [{ do: "open", title: "Open", view: "side", params: { x: 1 } }] }, { id: "far", title: "Far", actions: [{ do: "open", title: "Open", view: "nope", params: { x: 1 } }] },
      { id: "link", title: "Link", actions: [{ do: "link", title: "Go", url: "https://evil.example" }] }, row("bad", "two\nlines"), row("c1", "Bo"),
    ), source).map((h) => h.ref)).toEqual(["c1"]);
    for (const out of [null, "x", { screen: "detail", text: "Bo" }, { screen: "list" }, { items: [row("c1", "Bo")] }]) expect(hitsFromOwnApp(out, source)).toEqual([]);
    expect(hitsFromOwnApp(list(...Array.from({ length: 30 }, (_, i) => row(`r${i}`, `Bo ${i}`))), source)).toHaveLength(OWN_ROWS);
  });
});

describe("in the search", () => {
  const apps = [app("a"), app("slow"), app("broken")];
  const actions = apps.map((a) => act(`${a.id}.find.v1`, a.id)).concat(act("notes.search.v1", "dev.mini.notes"));
  const own = ownSources(apps, actions);
  const invoke = vi.fn(async (r: InvokeRequest): Promise<InvokeResponse> => {
    if (r.action === "slow.find.v1") return new Promise(() => undefined);
    if (r.action === "broken.find.v1") throw new Error("boom");
    return ok(r.action === "notes.search.v1" ? { notes: [{ id: "n", title: "Bo note" }] } : list(row("c1", "Bo Lind")));
  });
  it("rows of the quick ones are there while a slow one is still asked, and it is given up on soon", async () => {
    vi.useFakeTimers();
    const early: string[][] = [];
    const all = searchWorkspace(" bo ", actions, invoke, { workspace: "w" }, undefined, (r) => early.push(r.hits.map((h) => h.id)), undefined, own);
    await vi.advanceTimersByTimeAsync(10);
    expect(early.at(-1)).toEqual(["note:dev.mini.notes:n", "record:a:c1"]);
    await vi.advanceTimersByTimeAsync(OWN_WAIT_MS);
    const r = await all;
    expect(r.hits.map((h) => h.id)).toEqual(["note:dev.mini.notes:n", "record:a:c1"]);
    expect(r.hits[1]?.workspace).toBe("w");
    expect(invoke).toHaveBeenCalledWith({ action: "a.find.v1", input: { query: "bo" }, context: { workspace: "w" } });
  });
  it("a search of one place asks none of them, and too little typed asks nobody", async () => {
    invoke.mockClear();
    await searchWorkspace("bo", actions, invoke, undefined, new Set(["note"]), undefined, undefined, own);
    expect(invoke.mock.calls.map((c) => c[0].action)).toEqual(["notes.search.v1"]);
    await searchWorkspace("b", actions, invoke, undefined, undefined, undefined, undefined, own);
    expect(invoke).toHaveBeenCalledTimes(1);
  });
  it("opens where it was found, and is not kept on this device as opened lately", async () => {
    const h = { ...hitsFromOwnApp(list(row("c1", "Bo Lind")), own[0]!)[0]!, workspace: "w" };
    expect(await checkHit(h, { actions, invoke, context: () => ({ workspace: "w" }), installed: () => true })).toEqual({ ok: true, target: { appId: "a", params: { table: "customers", record: "c1" } } });
    expect((await checkHit(h, { actions, invoke, context: () => ({ workspace: "other" }), installed: () => true })).ok).toBe(false);
    expect(openedOf(h, "w", 1)).toBeNull();
  });
});
