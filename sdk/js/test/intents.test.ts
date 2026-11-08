import { describe, expect, it } from "vitest";
import { createMini } from "../src/mini";
import { checkWidgetData, intentOf } from "../src/index";
import { INIT, fakeRoot, makeFetch, makeShell, readyMini, tick } from "./harness";

describe("mini.intents", () => {
  it("sends intent.send over the bridge and reads intent.result", async () => {
    const { mini, shell } = await readyMini();
    const p = mini.intents.send({ intent: "share.url", data: { url: "https://a.example", title: "A" } });
    await tick(10);
    const sent = shell.fromApp.find((m) => m.type === "intent.send");
    expect(sent).toMatchObject({ mini: 1, intent: "share.url", data: { url: "https://a.example", title: "A" } });
    expect(sent.choose).toBeUndefined();
    shell.send({ type: "intent.result", re: sent.id, ok: true, handler: "dev.mini.notes/notes.create.v1", output: { id: "n1" }, status: "ok" });
    expect(await p).toEqual({ ok: true, handler: "dev.mini.notes/notes.create.v1", output: { id: "n1" }, status: "ok" });
  });

  it("reports a cancelled chooser and validates input", async () => {
    const { mini, shell } = await readyMini();
    const p = mini.intents.send({ intent: "ask.agent", data: { prompt: "why" }, choose: true });
    await tick(10);
    const sent = shell.fromApp.find((m) => m.type === "intent.send");
    expect(sent.choose).toBe(true);
    shell.send({ type: "intent.result", re: sent.id, ok: false, handler: null, status: "cancelled", error: { code: "not_found", message: "Cancelled" } });
    const r = await p;
    expect(r.ok).toBe(false);
    expect(r.handler).toBeNull();
    expect(r.error?.code).toBe("not_found");
    await expect(mini.intents.send({ intent: "Bad Name", data: {} } as any)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(mini.intents.send({ intent: "share.text", data: "x" } as any)).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("delivers the open intent once and later hand-offs to mini.on('intent')", async () => {
    const shell = makeShell({ init: { view: { ...INIT.view, params: { intent: "create.note", data: { text: "hi" }, from: "dev.mini.browser" } } } });
    const mini = createMini({ bridge: shell.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root: fakeRoot() });
    await mini.ready();
    expect(mini.intents.initial()).toEqual({ intent: "create.note", data: { text: "hi" }, from: "dev.mini.browser" });
    const got: unknown[] = [];
    mini.on("intent", (i) => got.push(i));
    mini.on("intent", (i) => got.push(["second", i.intent]));
    await tick(5);
    expect(got).toEqual([{ intent: "create.note", data: { text: "hi" }, from: "dev.mini.browser" }]);
    shell.send({ type: "command", name: "view.params", args: { params: { intent: "share.url", data: { url: "https://b.example" } } } });
    shell.send({ type: "command", name: "view.params", args: { params: { other: 1 } } });
    await tick(10);
    expect(got.slice(1)).toEqual([{ intent: "share.url", data: { url: "https://b.example" }, from: undefined }, ["second", "share.url"]]);
  });

  it("intentOf reads view params", () => {
    expect(intentOf({ intent: "open.url", data: { url: "file:///a" } })?.intent).toBe("open.url");
    expect(intentOf({ intent: "nodot" })).toBeNull();
    expect(intentOf(null)).toBeNull();
  });
});

describe("mini.status", () => {
  it("sets and clears through notify/status and answers clicks and menus", async () => {
    const { mini, shell, calls } = await readyMini(() => ({ json: { ok: true } }));
    await mini.status.set({ icon: "download", text: "2", progress: 0.5, menu: [{ id: "show", label: "Show" }] });
    await mini.status.clear();
    expect(calls.map((c) => [c.url.replace(INIT.hostUrl, ""), c.body])).toEqual([
      ["/api/v1/cap/notify/status", { icon: "download", text: "2", progress: 0.5, menu: [{ id: "show", label: "Show" }] }],
      ["/api/v1/cap/notify/status", { clear: true }],
    ]);
    const seen: unknown[] = [];
    const off = mini.status.onClick(() => { seen.push("click"); });
    mini.status.onMenu((id) => { seen.push(["menu", id]); });
    shell.send({ type: "command", name: "status.click", id: "s1" });
    shell.send({ type: "command", name: "status.menu", args: { id: "show" }, id: "s2" });
    await tick(20);
    expect(seen).toEqual(["click", ["menu", "show"]]);
    expect(shell.fromApp.find((m) => m.re === "s1")?.output).toEqual({ ok: true });
    off();
    shell.send({ type: "command", name: "status.click", id: "s3" });
    await tick(20);
    expect(shell.fromApp.find((m) => m.re === "s3")?.error).toMatchObject({ code: "not_found" }); // no handler: the shell tries the next frame
  });
});

describe("mini.widgets", () => {
  it("lists widgets and checks the data of a widget action", async () => {
    const { mini } = await readyMini((c) => {
      if (c.url.includes("/api/v1/widgets")) return { json: { widgets: [{ key: "a/w", appId: "a", action: "a.widget.v1", id: "w", title: "W" }] } };
      if (c.body?.action === "a.widget.v1") return { json: { status: "ok", output: { kind: "metric", value: 3 }, invocation: "inv_1" } };
      return { json: { status: "ok", output: { kind: "metric" }, invocation: "inv_2" } };
    });
    const list = await mini.widgets.list();
    expect(list[0]!.key).toBe("a/w");
    expect(await mini.widgets.data(list[0]!)).toEqual({ kind: "metric", value: 3 });
    await expect(mini.widgets.data({ action: "b.widget.v1" })).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("checkWidgetData mirrors the host's rules", () => {
    expect(checkWidgetData({ kind: "list", items: [{ title: "A", tint: "ok", open: { app: "x" }, action: { id: "a.b.v1", label: "Go" } }] })).toBeNull();
    expect(checkWidgetData({ kind: "list", items: [{ title: "" }] })).toMatch(/title/);
    expect(checkWidgetData({ kind: "chart", series: [{ name: "s", points: [["Mon", 1]] }] })).toBeNull();
    expect(checkWidgetData({ kind: "chart", series: [{ name: "s", points: [[1]] }] })).toMatch(/points/);
    expect(checkWidgetData({ kind: "table", columns: ["a"], rows: [[1, "x"]] })).toBeNull();
    expect(checkWidgetData({ kind: "empty", empty: { text: "None" } })).toBeNull();
    expect(checkWidgetData({ kind: "progress", progress: { value: 1 } })).toMatch(/max/);
    expect(checkWidgetData({ kind: "pie" })).toMatch(/kind/);
  });
});
