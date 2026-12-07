// mini.request / hostFetch / wsUrl, mini.notify, the webview helpers the Browser needs, and the shell's real context-menu reply
// (docs/PUNCHLIST.md PL-23). Fakes only: a fake shell, a fake host.
import { describe, expect, it } from "vitest";
import { createMini } from "../src/mini";
import { INIT, fakeRoot, makeFetch, makeShell, readyMini, tick } from "./harness";

describe("mini.request and mini.hostFetch", () => {
  it("calls the host with the app token and unwraps JSON", async () => {
    const { mini, calls } = await readyMini((c) => ({ json: { ok: true, path: c.url.replace(INIT.hostUrl, "") } }));
    expect(await mini.request("GET", "/api/v1/status")).toEqual({ ok: true, path: "/api/v1/status" });
    expect(await mini.request("POST", "/api/v1/packages/publish", { path: "/tmp/x.minipkg" })).toMatchObject({ ok: true });
    expect(calls[1]).toMatchObject({ method: "POST", body: { path: "/tmp/x.minipkg" } });
    expect(calls[1]!.headers).toMatchObject({ Authorization: `Bearer ${INIT.token}`, "Content-Type": "application/json" });
  });

  it("sends a FormData body as it is, with no JSON content type (multipart uploads)", async () => {
    const seen: { body: unknown; headers: Record<string, string> }[] = [];
    const shell = makeShell();
    const mini = createMini({
      bridge: shell.bridge, root: fakeRoot(),
      fetch: async (_u, init) => { seen.push({ body: init?.body, headers: (init?.headers ?? {}) as Record<string, string> }); return new Response("{}", { status: 200 }); },
    });
    await mini.ready();
    const fd = new FormData();
    fd.append("file", new Blob(["hello"]), "a.minipkg");
    await mini.request("POST", "/api/v1/portal/acct/packages", fd);
    expect(seen[0]!.body).toBe(fd);
    expect(seen[0]!.headers["Content-Type"]).toBeUndefined();
    expect(seen[0]!.headers.Authorization).toBe(`Bearer ${INIT.token}`);
    const bytes = new Uint8Array([1, 2, 3]);
    await mini.request("PUT", "/api/v1/x", bytes);
    expect(seen[1]!.body).toBe(bytes);
    shell.close();
  });

  it("maps host errors to MiniApiError", async () => {
    const { mini } = await readyMini(() => ({ status: 403, json: { error: { code: "forbidden", message: "No." } } }));
    await expect(mini.request("GET", "/api/v1/requests")).rejects.toMatchObject({ code: "forbidden", message: "No." });
  });

  it("hostFetch returns the raw response with the token added", async () => {
    const { mini, calls } = await readyMini(() => ({ json: { v: 1 } }));
    const r = await mini.hostFetch("/api/v1/status", { method: "GET", headers: { Accept: "text/plain" } });
    expect(r.status).toBe(200);
    expect(calls[0]!.headers).toMatchObject({ Authorization: `Bearer ${INIT.token}`, Accept: "text/plain" });
  });

  it("never sends the token anywhere but the host: full URLs and protocol-relative paths are refused", async () => {
    const { mini, calls } = await readyMini();
    for (const bad of ["https://evil.example/x", "//evil.example/x", "api/v1/status", "\\\\evil", ""]) {
      await expect(mini.hostFetch(bad)).rejects.toMatchObject({ code: "invalid_input" });
      await expect(mini.request("GET", bad)).rejects.toMatchObject({ code: "invalid_input" });
      expect(() => mini.wsUrl(bad)).toThrow(/not a host path/);
    }
    expect(calls).toHaveLength(0);
  });

  it("standalone mode strips a trailing slash from hostUrl", async () => {
    const shell = makeShell({ autoInit: false });
    const f = makeFetch(() => ({ json: {} }));
    const mini = createMini({ bridge: shell.bridge, fetch: f.fetch, root: fakeRoot() });
    await mini.ready({ standalone: { hostUrl: "http://127.0.0.1:7410/", token: "tok_standalone_01" } });
    expect(mini.hostUrl).toBe("http://127.0.0.1:7410");
    await mini.request("GET", "/api/v1/status");
    expect(f.calls[0]!.url).toBe("http://127.0.0.1:7410/api/v1/status");
    shell.close();
  });
});

describe("mini.notify", () => {
  it("calls notify/toast with undo and view, island and badge", async () => {
    const { mini, calls } = await readyMini();
    await mini.notify.toast("Saved");
    await mini.notify.toast({ text: "Note deleted", action: "Undo", undo: { action: "notes.restore.v1", input: { id: "n_1" } } });
    await mini.notify.toast({ text: "Done", action: "Open", view: { viewId: "main", params: { id: 1 } } });
    await mini.notify.island("working", "Syncing", 0.5);
    await mini.notify.badge(3);
    expect(calls.map((c) => [c.url.split("/cap/")[1], c.body])).toEqual([
      ["notify/toast", { text: "Saved" }],
      ["notify/toast", { text: "Note deleted", action: "Undo", undo: { action: "notes.restore.v1", input: { id: "n_1" } } }],
      ["notify/toast", { text: "Done", action: "Open", view: { viewId: "main", params: { id: 1 } } }],
      ["notify/island", { state: "working", text: "Syncing", progress: 0.5 }],
      ["notify/badge", { count: 3 }],
    ]);
  });
});

describe("mini.webview for the Browser", () => {
  async function native() {
    const r = await readyMini((c) => {
      const op = c.url.split("/cap/")[1];
      if (op === "host.webview/create") return { json: { id: "wv_1" } };
      if (op === "host.webview/find") return { json: { found: true, count: 4, index: 1 } };
      if (op === "host.webview/eval") return { json: { result: { title: "Hi" } } };
      if (op === "host.webview/capture") return { json: { png: "iVBOR", mime: "image/png" } };
      if (op === "host.webview/list") return { json: { webviews: [{ id: "wv_1", url: "https://a.example/", title: "A", loading: false }] } };
      return { json: {} };
    });
    return r;
  }
  const bounds = { x: 0, y: 0, w: 10, h: 10 };

  it("create passes private, agent, engine, scale and the view instance", async () => {
    const { mini, calls } = await native();
    await mini.webview.create({ url: "https://a.example/", bounds, private: true, agent: false, engine: "dev.mini.engine.chromium", scale: 2, thirdPartyCookies: "block" });
    expect(calls[0]!.body).toEqual({ url: "https://a.example/", bounds, private: true, agent: false, viewInstance: "i1", engine: "dev.mini.engine.chromium", scale: 2, thirdPartyCookies: "block" });
    await mini.webview.create({ url: "https://b.example/", bounds, viewInstance: "pop_win_1" });
    expect(calls[1]!.body).toMatchObject({ viewInstance: "pop_win_1" });
  });

  it("has stop, zoom, find, eval, capture and list", async () => {
    const { mini, calls } = await native();
    const wv = await mini.webview.create({ url: "https://a.example/", bounds });
    await wv.stop();
    await wv.zoom(1.25);
    expect(await wv.find("needle", true)).toEqual({ found: true, count: 4, index: 1 });
    expect(await wv.eval<{ title: string }>("({title: document.title})")).toEqual({ title: "Hi" });
    expect(await wv.capture()).toMatchObject({ png: "iVBOR" });
    expect(await wv.call("snapshot", { maxNodes: 50 })).toEqual({});
    expect(await mini.webview.list()).toEqual([{ id: "wv_1", url: "https://a.example/", title: "A", loading: false }]);
    expect(calls.slice(1).map((c) => [c.url.split("/cap/")[1], c.body])).toEqual([
      ["host.webview/stop", { id: "wv_1" }],
      ["host.webview/zoom", { factor: 1.25, id: "wv_1" }],
      ["host.webview/find", { text: "needle", backwards: true, id: "wv_1" }],
      ["host.webview/eval", { script: "({title: document.title})", id: "wv_1" }],
      ["host.webview/capture", { id: "wv_1" }],
      ["host.webview/snapshot", { maxNodes: 50, id: "wv_1" }],
      ["host.webview/list", {}],
    ]);
  });

  it("delivers events in the host's shape: `event`, with `kind` as the old name", async () => {
    class WS { static all: WS[] = []; readyState = 1; onopen: (() => void) | null = null; onmessage: ((e: { data: unknown }) => void) | null = null; onclose: (() => void) | null = null; constructor(public url: string) { WS.all.push(this); queueMicrotask(() => this.onopen?.()); } close() {} }
    const { mini } = await readyMini((c) => (c.url.endsWith("/host.webview/create") ? { json: { id: "wv_9" } } : { json: {} }), { WebSocket: WS as never });
    const wv = await mini.webview.create({ url: "https://a.example/", bounds });
    const got: { event: string; kind: string; url?: string; canGoBack?: boolean }[] = [];
    wv.on((e) => got.push(e));
    await tick();
    const ws = WS.all[0]!;
    ws.onmessage!({ data: JSON.stringify({ type: "webview.event", appId: INIT.app.id, id: "wv_9", event: "navigated", url: "https://a.example/x", canGoBack: true }) });
    ws.onmessage!({ data: JSON.stringify({ type: "webview.event", appId: INIT.app.id, id: "someone_else", event: "title", title: "no" }) });
    expect(got).toEqual([expect.objectContaining({ event: "navigated", kind: "navigated", url: "https://a.example/x", canGoBack: true })]);
  });
});

describe("mini.ui.contextMenu", () => {
  it("reads the shell's real reply: commandResult {output: {selected}}", async () => {
    const { mini, shell } = await readyMini();
    const p = mini.ui.contextMenu([{ id: "copy", label: "Copy" }, { id: "del", label: "Delete", danger: true }], { x: 4, y: 5 });
    await tick();
    const rq = shell.fromApp.find((m) => m.type === "contextMenu");
    expect(rq).toMatchObject({ x: 4, y: 5 });
    expect(rq.at).toBeUndefined();
    shell.send({ type: "commandResult", re: rq.id, output: { selected: "del" } });
    expect(await p).toBe("del");
    const p2 = mini.ui.contextMenu([{ id: "copy", label: "Copy" }]);
    await tick();
    shell.send({ type: "commandResult", re: shell.fromApp.filter((m) => m.type === "contextMenu").at(-1).id, output: { selected: null } });
    expect(await p2).toBeNull();
  });
});

describe("commands with nobody to answer", () => {
  it("a mini.on('command') listener does not stop the not_found answer (listeners are notifications)", async () => {
    const { mini, shell } = await readyMini();
    const seen: string[] = [];
    mini.on("command", (c) => seen.push(c.name)); // note: returns a number; must not count as an answer
    shell.send({ type: "command", name: "browser.read.v1", id: "c9" });
    shell.send({ type: "command", name: "toast.action", args: { action: "Undo" } }); // no id: nothing to answer
    await tick(120);
    expect(seen).toEqual(["browser.read.v1", "toast.action"]);
    const results = shell.fromApp.filter((m) => m.type === "commandResult");
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ re: "c9", error: { code: "not_found" } });
  });
});
