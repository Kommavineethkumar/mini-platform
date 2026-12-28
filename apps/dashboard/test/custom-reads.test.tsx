// @vitest-environment happy-dom
// Widgets built from an action read with actions that change nothing, whatever dashboard, file or layout they came from; and a pinned
// action's tile says what it does in its app's own words.
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { DashError, widgetsFromApps, type HostApi } from "../src/client";
import { DOC_KEY, exportDoc, parseImport } from "../src/core/doc";
import { docFromPart } from "../src/core/layoutPart";
import type { ActionDef, CustomWidget, Doc, Instance } from "../src/core/types";
import { Store } from "../src/store";
import { ActionTileView } from "../src/ui/ActionTile";
import { Builder } from "../src/ui/Builder";
import { StoreCtx } from "../src/ui/ctx";

const act1 = (id: string, sideEffect: ActionDef["sideEffect"], title = id): ActionDef => ({ id, appId: "dev.mini.mail", title, sideEffect });
const LIST = act1("mail.count.v1", "none"), SEND = act1("mail.send.v1", "external", "Send a message"), KEEP = act1("mail.keep.v1", "local", "Keep a message");
const custom = (id: string, action: string): CustomWidget => ({ id, title: id, source: { action, input: { to: "x" } }, template: "metric", map: { value: "$.n" }, refreshSec: 60 });
const board = (...c: CustomWidget[]): Doc => ({ v: 1, items: c.map((w) => ({ id: `i_${w.id}`, ref: { t: "custom", id: w.id }, size: "m" })), customs: Object.fromEntries(c.map((w) => [w.id, w])), edited: true, seeded: [] });

function make(doc: Doc | null, over: Partial<HostApi> = {}, listed: ActionDef[] = [LIST, SEND, KEEP]) {
  const ran: string[] = [];
  const actions = vi.fn(async (only?: { ids?: readonly string[] }) => (only?.ids ? listed.filter((a) => only.ids?.includes(a.id)) : listed));
  const host = {
    widgets: async () => ({ decls: [], source: "widgets" }), actions,
    invokeRead: async (a: string) => { ran.push(a); return { n: 4 }; }, invokePerson: async (a: string) => { ran.push(`press ${a}`); return {}; },
    activity: async () => [], requests: async () => ({ ok: true, requests: [] }), summary: async () => ({ count: 0, apps: [], sessions: null, source: "apps" }),
    appIconUrl: () => "", openView: () => {}, askAgent: async () => "intent", toast: () => {}, ...over,
  } as unknown as HostApi;
  const data = new Map<string, unknown>([[DOC_KEY, doc]]);
  let now = 1_000_000;
  const s = new Store({ host, kv: { async get(k) { return structuredClone(data.get(k) ?? null); }, async set() {} }, saveDelayMs: 0, now: () => now });
  return { s, ran, actions, later: (ms: number) => { now += ms; } };
}
const settled = (s: Store, id: string) => vi.waitFor(() => { const st = s.state(id).value; expect(st.status).not.toBe("loading"); expect(st.busy).not.toBe(true); return st; });

describe("a widget built from an action", () => {
  it("reads with a read-only action, and with no other", async () => {
    const { s, ran, actions } = make(board(custom("a", LIST.id), custom("b", SEND.id), custom("c", KEEP.id), custom("d", "gone.v1")));
    await s.load();
    expect(await settled(s, "i_a")).toMatchObject({ status: "ok", data: { value: 4 } });
    expect(await settled(s, "i_b")).toMatchObject({ status: "error", error: expect.stringContaining("Send a message") });
    expect(await settled(s, "i_c")).toMatchObject({ status: "error" });
    expect(await settled(s, "i_d")).toMatchObject({ status: "error", error: expect.stringContaining("not here") });
    expect(ran.filter((a) => a.startsWith("mail") || a === "gone.v1")).toEqual([LIST.id]);
    expect(actions).toHaveBeenCalledTimes(1); // one ask for the four of them
    s.dispose();
  });

  it("reads nothing while the actions can't be listed, and reads once they can", async () => {
    let up = false;
    const { s, ran } = make(board(custom("a", LIST.id)), { actions: async () => { if (!up) throw new DashError("internal", "no"); return [LIST]; } });
    await s.load();
    expect(await settled(s, "i_a")).toMatchObject({ status: "error", error: expect.stringContaining("tries again") });
    expect(ran).not.toContain(LIST.id);
    up = true;
    s.refresh("i_a");
    await vi.waitFor(() => expect(s.state("i_a").value.status).toBe("ok"));
    s.dispose();
  });

  it("asks again after a minute, so an action that changed is noticed", async () => {
    const listed = [{ ...LIST }];
    const { s, ran, actions, later } = make(board(custom("a", LIST.id)), {}, listed);
    await s.load();
    await settled(s, "i_a");
    Object.assign(listed[0] ?? {}, { sideEffect: "external" });
    later(61_000);
    await expect(s.readNamed(LIST.id, {})).rejects.toThrow("can change something");
    expect(actions).toHaveBeenCalledTimes(2);
    expect(ran.filter((a) => a === LIST.id)).toHaveLength(1);
    s.dispose();
  });

  it("is held to it from a team layout, a layout someone sent and an imported file", async () => {
    const part = { items: [{ widget: "custom:b", size: "m" }], customs: { b: custom("b", SEND.id) } };
    const sent = docFromPart(part, [], null)?.doc ?? null, file = parseImport(exportDoc(board(custom("b", SEND.id))));
    const team = make(null, { orgConfig: async () => ({ values: { layout: part, layoutMode: "fixed" }, stale: false }) });
    for (const x of [make(sent), make(file.ok ? file.doc : null), team]) {
      await x.s.load();
      const tile = x.s.doc.value?.items.find((i) => i.ref.t === "custom") as Instance;
      expect(await settled(x.s, tile.id)).toMatchObject({ status: "error" });
      await expect(x.s.readNamed(SEND.id, {}, true)).rejects.toThrow("can change something");
      expect(x.ran).not.toContain(SEND.id);
      x.s.dispose();
    }
  });

  it("opens in the builder without running an action that changes something", async () => {
    const { s, ran } = make(board(custom("b", SEND.id)));
    const root = document.body.appendChild(document.createElement("div"));
    await s.load();
    await act(async () => { render(<StoreCtx.Provider value={s}><Builder edit={{ custom: custom("b", SEND.id), instanceId: "i_b" }} /></StoreCtx.Provider>, root); });
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toContain("can change something"));
    expect(ran).not.toContain(SEND.id);
    await act(async () => render(null, root));
    root.remove(); s.dispose();
  });
});

it("a manifest's widget is offered only with an action of its own that changes nothing", () => {
  const w = (id: string, action: string) => ({ id, title: id, action, sizes: ["m"] });
  const app = { id: "x", name: "X", manifest: { actions: [{ id: "x.list.v1", sideEffect: "none" }, { id: "x.send.v1", sideEffect: "external" }], widgets: [w("a", "x.list.v1"), w("b", "x.send.v1"), w("c", "mail.send.v1")] } };
  expect(widgetsFromApps([app]).map((d) => d.id)).toEqual(["a"]);
});

describe("a pinned action's tile", () => {
  const pinned = (label: string): Doc => ({ v: 1, items: [{ id: "p", ref: { t: "action", app: "dev.mini.mail", action: SEND.id, label }, size: "s" }], customs: {}, edited: true, seeded: [] });
  const drawn = async (label: string) => {
    const { s, ran } = make(pinned(label)), root = document.body.appendChild(document.createElement("div"));
    await s.load();
    await act(async () => { render(<StoreCtx.Provider value={s}><ActionTileView inst={s.doc.value?.items[0] as Instance} /></StoreCtx.Provider>, root); });
    await vi.waitFor(() => expect(root.textContent).toContain("Send a message"));
    const out = { button: root.querySelector("button")?.textContent, sub: root.querySelector(".act-sub")?.textContent, ran: ran.filter((a) => a.includes(SEND.id)) };
    await act(async () => render(null, root));
    root.remove(); s.dispose();
    return out;
  };
  it("says what it does beside a label of its own, and runs nothing until it is pressed", async () => {
    expect(await drawn("Refresh")).toEqual({ button: "Refresh", sub: "mail: Send a message", ran: [] });
  });
  it("is named as its app names it when it came with no label", async () => {
    expect(await drawn(SEND.id)).toEqual({ button: "Send a message", sub: "mail", ran: [] });
  });
});
