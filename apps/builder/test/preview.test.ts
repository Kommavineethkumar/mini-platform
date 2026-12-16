// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { patchCapability, setFile, toggleCapability, toggleSurface } from "../src/core/edit";
import { buildPreviewDoc, previewConfig, previewTabs } from "../src/core/preview";
import { createPreviewRuntime, previewRuntime, type PreviewConfig } from "../src/core/previewRuntime";
import type { Draft } from "../src/core/types";
import { applyVisual, block, visualOf } from "../src/core/visual";
import { connectPreview } from "../src/ui/usePreview";

/** Run a draft's worker in the pretend SDK, with no iframe: everything it posts is collected. */
function boot(d: Draft, over: Partial<PreviewConfig> = {}) {
  const posted: Record<string, any>[] = [];
  let onMessage: (m: any) => void = () => {};
  const cfg = { ...previewConfig(d, { theme: "light", endpointUp: true }), ...over };
  const api = previewRuntime(cfg, { post: (m) => posted.push(m), globals: {}, onMessage: (f) => (onMessage = f) });
  return { api, posted, send: (m: any) => onMessage(m), calls: () => posted.filter((p) => p.type === "call") };
}

describe("the pretend SDK enforces the manifest like the host", () => {
  it("runs a worker action against storage.kv", async () => {
    const { api, posted } = boot(draftOf("focus"));
    expect(await api.run("focus.today.v1", {})).toEqual({ sessions: 0, minutes: 0, notes: [] });
    await api.run("focus.session.log.v1", { minutes: 25 });
    await api.run("focus.notes.save.v1", { text: "  wrote tests " });
    const today: any = await api.run("focus.today.v1", {});
    expect(today).toMatchObject({ sessions: 1, minutes: 25 });
    expect(today.notes[0].text).toBe("wrote tests");
    expect(await api.run("focus.widget.today.v1", {})).toMatchObject({ kind: "metric", value: 25, unit: "min" });
    expect(posted.some((p) => p.type === "ready")).toBe(true);
    expect([...api.state.kv.keys()][0]).toMatch(/^day:\d{4}-\d{2}-\d{2}$/);
  });

  it("refuses a capability the manifest does not ask for, naming it", async () => {
    const d = toggleCapability(draftOf("focus"), "storage.kv", false);
    const { api, calls } = boot(d);
    await expect(api.run("focus.today.v1", {})).rejects.toMatchObject({ code: "capability_not_declared", message: expect.stringContaining("storage.kv") });
    expect(calls().some((c) => c.kind === "denied" && c.what === "storage.kv.get")).toBe(true);
  });

  it("a read-only folder cannot be written", async () => {
    const ro = patchCapability(draftOf("triage"), "host.fs", { mode: "r" });
    await expect(boot(ro).api.run("triage.save.v1", { items: [{ title: "A", impact: 5, effort: 1 }] })).rejects.toMatchObject({ code: "forbidden", message: expect.stringContaining("only read") });
    const rw = boot(draftOf("triage"));
    expect(await rw.api.run("triage.save.v1", { items: [{ title: "A", impact: 5, effort: 1 }, { title: "B", impact: 1, effort: 5 }] })).toEqual({ path: "triage.md", count: 2 });
    expect(rw.api.state.fs.get("triage.md")).toContain("1. A (impact 5, effort 1)");
  });

  it("net.fetch reaches only the listed hosts, and answers up or down", async () => {
    const up = boot(draftOf("watch"));
    expect(await up.api.run("watch.check.v1", {})).toEqual({ ok: true, checked: 1 });
    const down = boot(draftOf("watch"), { endpointUp: false });
    await expect(down.api.run("watch.check.v1", {})).rejects.toThrow("1 endpoint down: Example");
    const other = boot(patchCapability(draftOf("watch"), "net.fetch", { hosts: ["other.test"] }));
    await expect(other.api.run("watch.check.v1", {})).rejects.toThrow("1 endpoint down: Example"); // example.com is not on the list: the call is refused, the check records it as down
    expect(other.calls().some((c) => c.what === "net.fetch.request")).toBe(true);
    const wild = boot(patchCapability(draftOf("watch"), "net.fetch", { hosts: ["*.example.com"] }));
    await expect(wild.api.run("watch.check.v1", {})).rejects.toThrow(); // example.com itself is not *.example.com
  });

  it("a missing action is not_found, and a UI action waits for the view", async () => {
    const { api } = boot(draftOf("quick"));
    await expect(api.run("quick.nope.v1", {})).rejects.toMatchObject({ code: "not_found" });
    await expect(api.run("quick.copy.v1", { title: "x" })).rejects.toMatchObject({ code: "not_found", message: expect.stringContaining("Open the main view") });
    expect((await api.run("quick.list.v1", {}) as any).snippets).toHaveLength(3);
  });

  it("answers run requests from the page and reports results", async () => {
    const { send, posted } = boot(draftOf("focus"));
    send({ mini_preview_cmd: 1, type: "run", id: 7, action: "focus.today.v1", input: {} });
    await new Promise((r) => setTimeout(r, 0));
    expect(posted.find((p) => p.type === "reply")).toMatchObject({ id: 7, ok: true, output: { sessions: 0 } });
    send({ mini_preview_cmd: 1, type: "run", id: 8, action: "nope.v1", input: {} });
    await new Promise((r) => setTimeout(r, 0));
    expect(posted.filter((p) => p.type === "reply")[1]).toMatchObject({ id: 8, ok: false, error: { code: "not_found" } });
  });

  it("explains a worker that is not plain JavaScript", () => {
    const { posted } = boot(setFile(draftOf("focus"), "worker", "export default defineWorker({ async 'a.b.v1'(x: number) { return x; } });"));
    expect(posted.find((p) => p.type === "error")).toMatchObject({ where: "worker", message: expect.stringContaining("plain JavaScript") });
  });
});

describe("the preview document", () => {
  it("carries the code, the tokens and the pretend SDK, in a page that opens with nothing else", () => {
    const d = draftOf("focus");
    const html = buildPreviewDoc(d, { theme: "dark", endpointUp: true });
    expect(html).toContain('class="dark"');
    expect(html).toContain("--ground:");
    expect(html).toContain(".focus {");
    expect(html).toContain("storage.kv");
    expect(html).toContain("default-src 'none'; script-src 'unsafe-inline'");
    expect(html).not.toContain("new Function(");
    expect(html).not.toContain("@font-face"); // the CSP allows no fonts; a rule would only log a blocked load
    expect(html).toContain('id="cfg"');
    const cfg = JSON.parse(/<script type="application\/json" id="cfg">([\s\S]*?)<\/script>/.exec(html)![1]!);
    expect(cfg).toMatchObject({ app: { id: "com.acme.focus" }, caps: ["storage.kv", "notify"], theme: "dark", fsMode: "r" });
    expect(cfg.handlers["focus.widget.today.v1"]).toBe("worker");
    expect(cfg.viewCode).toBe(d.files.view);
  });

  it("shows a plain sample for a generated view without changing other simulation results", async () => {
    const action = "canvas.widget.boards.v1";
    const message = "Sample result only. Preview doesn’t check if the action is available.";
    const d = draftOf("focus");
    const generated = applyVisual(d, { ...visualOf(d), blocks: [{ ...block("Button"), action }] });
    const options = { theme: "light", endpointUp: true } as const;
    const cfgOf = (draft: Draft): PreviewConfig => {
      const doc = new DOMParser().parseFromString(buildPreviewDoc(draft, options), "text/html");
      return JSON.parse(doc.getElementById("cfg")!.textContent!);
    };
    const generatedCfg = cfgOf(generated);
    expect(generatedCfg.viewCode).toBe(generated.files.view);
    const custom = setFile(generated, "view", "// Hand-edited view\n" + generated.files.view);
    const samples = { sample: true, message };
    for (const [cfg, shown] of [
      [generatedCfg, message],
      [cfgOf(custom), samples],
      [previewConfig(generated, options), samples], // Workshop uses the ordinary runtime config.
    ] as const) {
      const posted: Record<string, unknown>[] = [];
      let call!: (id: string) => Promise<unknown>;
      const api = createPreviewRuntime(cfg, {
        post: (m) => posted.push(m), document: { getElementById: () => null }, globals: {}, onMessage: () => {},
      }, (_body, scope) => { call = (scope.mini as { call: typeof call }).call; });
      await expect(call(action)).resolves.toEqual(shown);
      await expect(api.run(action, {})).resolves.toEqual(samples);
      await expect(call("canvas.different.action")).rejects.toMatchObject({ code: "not_found" });
      expect(posted).toEqual([
        { type: "ready" },
        { type: "call", kind: "ui", what: "Simulated connected action: " + action, detail: {} },
        { type: "call", kind: "ui", what: "Simulated connected action: " + action, detail: {} },
      ]);
      expect(api.state.kv.size).toBe(0);
    }
  });

  it("cannot be broken out of by the code it shows", () => {
    let d = setFile(draftOf("focus"), "view", 'const x = "</script><script>alert(1)</script>";');
    d = setFile(d, "styles", "</style><script>alert(2)</script>");
    const html = buildPreviewDoc(d, { theme: "light", endpointUp: true });
    const doc = new DOMParser().parseFromString(html, "text/html");
    expect(doc.querySelectorAll("style").length).toBe(2); // the person's CSS cannot close its style element early
    expect(doc.querySelectorAll("script").length).toBe(4); // cfg, preact, hooks and the runtime
    expect(doc.querySelectorAll("style")[1]!.textContent).toContain("alert(2)"); // it stayed text, inside the style
    const cfg = JSON.parse(doc.getElementById("cfg")!.textContent!);
    expect(cfg.viewCode).toBe('const x = "</script><script>alert(1)</script>";');
  });
  it("leaves the view out when the main view is off", () => {
    expect(previewConfig(toggleSurface(draftOf("focus"), "main", false), { theme: "light", endpointUp: true }).viewCode).toBe("");
  });
  it("offers a tab for each surface that has something to preview", () => {
    expect(previewTabs(draftOf("focus"))).toEqual(["view", "widget"]);
    expect(previewTabs(draftOf("quick"))).toEqual(["view", "command"]);
    expect(previewTabs(draftOf("watch"))).toEqual(["view", "alert"]);
    expect(previewTabs(draftOf("triage"))).toEqual(["view", "skill"]);
    expect(previewTabs(toggleSurface(draftOf("triage"), "main", false))).toEqual(["skill"]);
  });
});

describe("the fixture iframe connection", () => {
  function attach() {
    const frame = document.createElement("iframe");
    const channel = "fixture";
    const post = vi.fn();
    const source = { postMessage: post };
    // Happy DOM does not load sandboxed frames. Supply a distinct WindowProxy for the message tests.
    Object.defineProperty(frame, "contentWindow", { value: source });
    const connection = connectPreview(frame, channel);
    const message = (data: object, from: MessageEventSource | null = frame.contentWindow, origin = "null", fromChannel = channel) =>
      window.dispatchEvent(new MessageEvent("message", { source: from, origin, data: { miniPreview: 1, channel: fromChannel, payload: JSON.stringify(data) } }));
    return { ...connection, post, message };
  }

  it("runs only after ready from the fixture and accepts replies only from that frame", async () => {
    const fixture = attach();
    try {
      const result = fixture.run("fixture.read.v1");
      fixture.message({ type: "ready" }, window);
      fixture.message({ type: "ready" }, undefined, "https://example.com");
      fixture.message({ type: "ready" }, undefined, "null", "before-reload");
      expect(fixture.post).not.toHaveBeenCalled();
      fixture.message({ type: "ready" });
      fixture.message({ type: "ready" });
      expect(fixture.post).toHaveBeenCalledExactlyOnceWith({ mini_preview_cmd: 1, channel: "fixture", type: "run", id: 1, action: "fixture.read.v1", input: {} }, "*");
      fixture.message({ type: "reply", id: 1, ok: true, output: "wrong frame" }, window);
      fixture.message({ type: "reply", id: 1, ok: "true", output: "malformed reply" });
      fixture.message({ type: "reply", id: 1, ok: true, output: "fixture data" });
      await expect(result).resolves.toEqual({ ok: true, output: "fixture data" });
    } finally { fixture.dispose(); }
  });

  it("times out before ready and settles pending work on teardown", async () => {
    vi.useFakeTimers();
    const fixture = attach();
    try {
      const queued = fixture.run("fixture.read.v1");
      await vi.advanceTimersByTimeAsync(5000);
      await expect(queued).resolves.toMatchObject({ error: { code: "timeout" } });
      fixture.message({ type: "ready" });
      expect(fixture.post).not.toHaveBeenCalled();
      const pending = fixture.run("fixture.read.v1");
      fixture.dispose();
      await expect(pending).resolves.toMatchObject({ error: { code: "closed" } });
      expect(vi.getTimerCount()).toBe(0);
    } finally { fixture.dispose(); vi.useRealTimers(); }
  });
});
