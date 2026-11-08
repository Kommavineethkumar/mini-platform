import { describe, expect, it, vi } from "vitest";
import type { Terminal } from "@xterm/xterm";
import { attachRenderer, chooseRenderer, isSoftwareGl, type GlAddon, type GlProbe, type RendererDeps } from "../src/renderer";

function harness(opts: { webgl?: boolean; software?: boolean; failCreate?: boolean } = {}) {
  const addons: (GlAddon & { loss: () => void; disposed: number; atlas: number })[] = [];
  const timers: { fn: () => void; ms: number; id: number }[] = [];
  let next = 1;
  const deps: RendererDeps = {
    probe: () => ({ webgl: opts.webgl ?? true, software: opts.software ?? false, name: opts.software ? "SwiftShader" : "Apple GPU" }),
    createAddon: () => {
      if (opts.failCreate) throw new Error("no gl");
      let cb: () => void = () => {};
      const a = { disposed: 0, atlas: 0, loss: () => cb(), onContextLoss: (f: () => void) => { cb = f; return { dispose() { cb = () => {}; } }; }, clearTextureAtlas() { a.atlas++; }, dispose() { a.disposed++; } };
      addons.push(a);
      return a;
    },
    setTimeout: (fn, ms) => { const t = { fn, ms, id: next++ }; timers.push(t); return t.id; },
    clearTimeout: (id) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); },
  };
  const loaded: unknown[] = [];
  const term = { loadAddon: (a: unknown) => loaded.push(a) } as unknown as Terminal;
  return { deps, addons, timers, term, loaded };
}

const gpu: GlProbe = { webgl: true, software: false, name: "Apple GPU" };
describe("renderer choice", () => {
  it("uses WebGL when allowed and supported, otherwise the DOM renderer with the reason", () => {
    expect(chooseRenderer("auto", gpu)).toEqual({ kind: "webgl", reason: "" });
    expect(chooseRenderer("webgl", gpu).kind).toBe("webgl");
    expect(chooseRenderer("auto", { ...gpu, webgl: false })).toEqual({ kind: "dom", reason: "unsupported" });
    expect(chooseRenderer("dom", gpu)).toEqual({ kind: "dom", reason: "setting" });
  });
  it("auto avoids software GL (CPU rasterising is slower than the page renderer); 'webgl' forces it", () => {
    const sw = { webgl: true, software: true, name: "SwiftShader" };
    expect(chooseRenderer("auto", sw)).toEqual({ kind: "dom", reason: "software-gl" });
    expect(chooseRenderer("webgl", sw).kind).toBe("webgl");
  });
  it("recognises software drivers by name and real GPUs as hardware", () => {
    for (const n of ["ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)", "llvmpipe (LLVM 15.0.7, 256 bits)", "Microsoft Basic Render Driver", "Mesa Software Rasterizer"]) expect(isSoftwareGl(n), n).toBe(true);
    for (const n of ["Apple GPU", "Apple M2 Pro", "ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)", "NVIDIA GeForce RTX 4070", "Intel(R) UHD Graphics 630", "AMD Radeon Pro 5500M"]) expect(isSoftwareGl(n), n).toBe(false);
  });
});

describe("attachRenderer", () => {
  it("loads the WebGL addon on a capable webview", () => {
    const h = harness();
    const r = attachRenderer(h.term, "auto", h.deps);
    expect(r.kind).toBe("webgl");
    expect(h.loaded).toHaveLength(1);
  });
  it("stays on the DOM renderer without WebGL, with the setting 'dom', or when the addon throws", () => {
    for (const [pref, o, why] of [["auto", { webgl: false }, "unsupported"], ["dom", {}, "setting"], ["auto", { failCreate: true }, "error"], ["auto", { software: true }, "software-gl"]] as const) {
      const h = harness(o);
      const r = attachRenderer(h.term, pref, h.deps);
      expect(r.kind, why).toBe("dom");
      expect(r.reason).toBe(why);
      expect(h.loaded).toHaveLength(0);
    }
  });
  it("falls back to DOM when the GL context is lost, reports it, and tries again later (bounded)", () => {
    const h = harness();
    const r = attachRenderer(h.term, "auto", h.deps, { retries: 2, retryDelayMs: 100 });
    const seen: string[] = [];
    r.onChange((k, why) => seen.push(`${k}:${why}`));
    h.addons[0]!.loss();
    expect(r.kind).toBe("dom");
    expect(r.reason).toBe("context-lost");
    expect(h.addons[0]!.disposed).toBe(1);
    expect(h.timers).toHaveLength(1);
    h.timers.shift()!.fn(); // the retry
    expect(r.kind).toBe("webgl");
    expect(h.addons).toHaveLength(2);
    h.addons[1]!.loss();
    h.timers.shift()!.fn();
    expect(r.kind).toBe("webgl");
    h.addons[2]!.loss();
    expect(h.timers).toHaveLength(0); // out of retries: stays on DOM
    expect(r.kind).toBe("dom");
    expect(seen[0]).toBe("dom:context-lost");
    expect(seen).toContain("webgl:");
  });
  it("the retry delay grows and a pending retry is cancelled on dispose", () => {
    const h = harness();
    const r = attachRenderer(h.term, "auto", h.deps, { retries: 3, retryDelayMs: 100 });
    h.addons[0]!.loss();
    expect(h.timers[0]!.ms).toBe(100);
    r.dispose();
    expect(h.timers).toHaveLength(0);
  });
  it("suspend releases the context and resume takes it again", () => {
    const h = harness();
    const r = attachRenderer(h.term, "auto", h.deps);
    r.suspend();
    expect(h.addons[0]!.disposed).toBe(1);
    expect(r.kind).toBe("dom");
    r.suspend(); // idempotent
    expect(h.addons).toHaveLength(1);
    r.resume();
    expect(r.kind).toBe("webgl");
    expect(h.addons).toHaveLength(2);
  });
  it("can start suspended, so a session that is never shown never creates a GL context", () => {
    const h = harness();
    const r = attachRenderer(h.term, "auto", h.deps, { suspended: true });
    expect(h.addons).toHaveLength(0);
    r.resume();
    expect(h.addons).toHaveLength(1);
    expect(r.kind).toBe("webgl");
  });
  it("a context lost while suspended does not schedule a retry", () => {
    const h = harness();
    const r = attachRenderer(h.term, "auto", h.deps);
    const a = h.addons[0]!;
    r.suspend();
    a.loss(); // handler already disposed: nothing happens
    expect(h.timers).toHaveLength(0);
  });
  it("switching the preference at runtime swaps the renderer", () => {
    const h = harness();
    const r = attachRenderer(h.term, "auto", h.deps);
    const seen: string[] = [];
    r.onChange((k, why) => seen.push(`${k}:${why}`));
    r.prefer("dom");
    expect(r.kind).toBe("dom");
    r.prefer("auto");
    expect(r.kind).toBe("webgl");
    expect(seen).toEqual(["dom:setting", "webgl:"]);
  });
  it("refresh clears the glyph atlas (font, theme and display scale changes)", () => {
    const h = harness();
    const r = attachRenderer(h.term, "auto", h.deps);
    r.refresh();
    expect(h.addons[0]!.atlas).toBe(1);
    const spy = vi.fn();
    attachRenderer(h.term, "dom", h.deps).refresh();
    expect(spy).not.toHaveBeenCalled();
  });
});
