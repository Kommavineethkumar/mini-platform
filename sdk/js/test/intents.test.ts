import { describe, expect, it } from "vitest";
import { createMini } from "../src/mini";
import { checkWidgetData, intentOf, parseIntentBack } from "../src/index";
import { INIT, fakeRoot, makeFetch, makeShell, readyMini, tick } from "./harness";

describe("parseIntentBack", () => {
  it("gives back a plain copy of the view and its params, and nothing else", () => {
    const params = { noteId: "n1", at: { line: 3 } };
    const back = parseIntentBack({ view: "main", params, app: "dev.mini.other" });
    expect(back).toEqual({ view: "main", params });
    expect(back?.params).not.toBe(params);
  });
  it("is null for anything that is not a way back", () => {
    const loop: Record<string, unknown> = {}; loop.self = loop;
    for (const bad of [undefined, null, "main", 1, [], {}, { view: "main" }, { params: {} }, { view: "", params: {} }, { view: "  ", params: {} }, { view: 3, params: {} }, { view: "x".repeat(65), params: {} },
      { view: "main", params: [] }, { view: "main", params: "n1" }, { view: "main", params: { t: "é".repeat(2048) } }, { view: "main", params: loop }]) expect(parseIntentBack(bad)).toBeNull();
  });
});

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

  it("answers a view.params that carries an id once a listener got it (pop-out handoffs)", async () => {
    const { mini, shell } = await readyMini();
    const got: unknown[] = [];
    mini.on("params", (p) => got.push(p));
    shell.send({ type: "command", name: "view.params", id: "vp1", args: { tabId: "a", params: { tabId: "a" } } });
    await tick(10);
    expect(got).toEqual([{ tabId: "a" }]);
    expect(mini.view.params).toEqual({ tabId: "a" });
    expect(shell.fromApp.filter((m) => m.type === "commandResult" && m.re === "vp1")).toEqual([expect.objectContaining({ output: { received: true } })]);
  });

  it("holds view.params that arrive before the app listens, unanswered, then dispatches them in order", async () => {
    const { mini, shell } = await readyMini();
    // Right after init, before the app installed its listener (a pop-out posts its queued hand-offs then).
    shell.send({ type: "command", name: "view.params", id: "h1", args: { tabId: "a", params: { tabId: "a" } } });
    shell.send({ type: "command", name: "view.params", id: "h2", args: { tabId: "b", params: { tabId: "b" } } });
    await tick(10);
    expect(shell.fromApp.filter((m) => m.type === "commandResult")).toEqual([]); // no receipt for what no one got
    // As with SDKs before the hold: the property is the latest params at once (apps that only read it keep working).
    expect(mini.view.params).toEqual({ tabId: "b" });
    const got: unknown[] = [];
    mini.on("params", (p) => got.push(p));
    // A hand-off that comes after the listener but before the held ones went out queues behind them.
    shell.send({ type: "command", name: "view.params", id: "h3", args: { tabId: "c", params: { tabId: "c" } } });
    await tick(10);
    expect(got).toEqual([{ tabId: "a" }, { tabId: "b" }, { tabId: "c" }]);
    expect(shell.fromApp.filter((m) => m.type === "commandResult").map((m) => m.re)).toEqual(["h1", "h2", "h3"]);
    expect(mini.view.params).toEqual({ tabId: "c" });
  });

  it("an intent listener consumes a held intent hand-off; a view that never listens never answers", async () => {
    const { mini, shell } = await readyMini();
    shell.send({ type: "command", name: "view.params", id: "i1", args: { params: { intent: "share.url", data: { url: "https://x.example" } } } });
    shell.send({ type: "command", name: "view.params", id: "p1", args: { params: { plain: true } } });
    await tick(10);
    const intents: unknown[] = [];
    mini.on("intent", (i) => intents.push(i.intent));
    await tick(10);
    expect(intents).toEqual(["share.url"]);
    // The plain one is not an intent: it waits for a `params` listener (none comes), so it is never answered.
    expect(shell.fromApp.filter((m) => m.type === "commandResult").map((m) => m.re)).toEqual(["i1"]);
  });

  it("something sent while the app starts does not take the place of what it was opened with", async () => {
    const first = { intent: "share.text", data: { text: "one" } }, second = { intent: "share.text", data: { text: "two" } };
    const shell = makeShell({ init: { view: { ...INIT.view, params: first } } });
    const mini = createMini({ bridge: shell.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root: fakeRoot() });
    await mini.ready();
    shell.send({ type: "command", name: "view.params", id: "s2", args: { params: second } });
    await tick(10);
    expect(mini.view.params).toEqual(first);
    const got: unknown[] = [];
    mini.on("intent", (i) => got.push(i.data.text));
    await tick(10);
    expect(got).toEqual(["one", "two"]);
    expect(mini.view.params).toEqual(second);
    expect(mini.intents.initial()?.data).toEqual({ text: "one" }); // what the view was opened with, whatever came since
  });

  it("an app that hears view.params as a command gets each one that came before it listened, once and in order, and answers", async () => {
    const { mini, shell } = await readyMini();
    const send = (n: number) => shell.send({ type: "command", name: "view.params", id: `m${n}`, args: { params: { intent: "share.text", data: { n } } } });
    send(1); send(2);
    await tick(10);
    const got: number[] = [];
    mini.on("command", (c) => { if (c.name === "view.params") got.push((c.args as { params: { data: { n: number } } }).params.data.n); });
    send(3);
    await tick(10);
    send(4);
    await tick(10);
    mini.on("command", () => {});
    await tick(10);
    expect(got).toEqual([1, 2, 3, 4]);
    expect(shell.fromApp.filter((m) => m.type === "commandResult").map((m) => m.re)).toEqual(["m1", "m2", "m3", "m4"]);
  });

  it("keeps at most 64 held hand-offs, dropping the oldest unanswered", async () => {
    const { mini, shell } = await readyMini();
    for (let n = 0; n < 66; n++) shell.send({ type: "command", name: "view.params", id: `o${n}`, args: { params: { n } } });
    await tick(10);
    const got: number[] = [];
    mini.on("params", (p) => got.push(p.n as number));
    await tick(10);
    expect(got).toHaveLength(64);
    expect(got[0]).toBe(2);
    expect(got.at(-1)).toBe(65);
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
    await tick(120);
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
    const go = { id: "a.b.v1", label: "Go", icon: "check", done: "Done", undo: { id: "a.c.v1" } };
    expect(checkWidgetData({ kind: "metric", value: 1, actions: [go], add: { id: "a.b.v1", label: "Add", field: "text", input: {} } })).toBeNull();
    expect(checkWidgetData({ kind: "metric", value: 1, actions: [go, go, go, go] })).toMatch(/at most 3/);
    expect(checkWidgetData({ kind: "metric", value: 1, actions: [{ ...go, undo: {} }] })).toMatch(/actions\[0\]/);
    expect(checkWidgetData({ kind: "metric", value: 1, add: { id: "a.b.v1", label: "Add" } })).toMatch(/field/);
    expect(checkWidgetData({ kind: "chart", series: [{ name: "s", points: [["Mon", 1]] }] })).toBeNull();
    expect(checkWidgetData({ kind: "chart", series: [{ name: "s", points: [[1]] }] })).toMatch(/points/);
    expect(checkWidgetData({ kind: "table", columns: ["a"], rows: [[1, "x"]] })).toBeNull();
    expect(checkWidgetData({ kind: "empty", empty: { text: "None" } })).toBeNull();
    expect(checkWidgetData({ kind: "progress", progress: { value: 1 } })).toMatch(/max/);
    expect(checkWidgetData({ kind: "pie" })).toMatch(/kind/);
    const later = (hint: unknown) => checkWidgetData({ kind: "list", items: [{ title: "A", more: [go, { ...go, hint }] }] });
    for (const hint of [undefined, null, "", "Mon 28 Dec", "é".repeat(24)]) expect(later(hint)).toBeNull();
    for (const hint of ["é".repeat(25), 28, {}]) expect(later(hint)).toBe("items[0].more[1].hint must be at most 24 characters");
    expect(checkWidgetData({ kind: "metric", value: 1, endsAt: 1_766_570_400_000 })).toBeNull();
    for (const endsAt of ["10:00", 0, -1, 1.5, 9e15]) expect(checkWidgetData({ kind: "metric", value: 1, endsAt })).toBe("endsAt must be a time in milliseconds");
  });
});
