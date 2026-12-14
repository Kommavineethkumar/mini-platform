// @vitest-environment happy-dom
// A 1-shot `init` (protocol `InitBundle`): the shell puts what it would post right behind `init` into `init` itself. The SDK
// applies all of it before `ready()` resolves, raises the matching events one task later, keeps taking the separate
// messages, and works unchanged against a shell that bundles nothing.
import { afterEach, describe, expect, it } from "vitest";
import { createMini } from "../src/index";
import { lifecycleState, onLifecycle, setLifecycle, type LifecycleWindow } from "../src/lifecycle";
import { fakeRoot, makeFetch, makeShell, tick } from "./harness";

function fullRoot() {
  const props = new Map<string, string>();
  const attrs = new Map<string, string>();
  return {
    ...fakeRoot(), props, attrs,
    style: { setProperty: (k: string, v: string) => { props.set(k, v); }, removeProperty: (k: string) => props.delete(k) },
    setAttribute: (k: string, v: string) => { attrs.set(k, v); },
    removeAttribute: (k: string) => { attrs.delete(k); },
  };
}

/** A window whose parent sends nothing: `lifecycle` reaches its listeners only through `init`. */
function quietWindow(): LifecycleWindow {
  return { parent: {}, addEventListener: () => {}, removeEventListener: () => {} };
}

function start(init: Record<string, unknown> = {}) {
  const shell = makeShell({ init });
  const root = fullRoot();
  const mini = createMini({ bridge: shell.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root, document });
  return { shell, root, mini };
}

const BUNDLE = {
  accent: "#0A63D6", onAccent: "#ffffff",
  contrast: "more",
  packTokens: { ground: "#07080c", "r-md": "8px" }, packLayout: { field: "bottom" },
  sidebarVisible: false,
  audience: { locked: true, presenting: false, widgetsWhenLocked: "hide" },
  visible: false,
  eventMux: true, eventsConnected: true,
  lifecycle: "hidden",
  motion: "reduced",
  layoutOverrides: { header: { padding: { t: 4 } } },
};

const styleCss = () => document.getElementById("mini-layout-edit")?.textContent ?? null;

// The lifecycle state is the module's: let a test's pending events go out before the next one listens.
afterEach(async () => { await tick(); setLifecycle("active"); document.getElementById("mini-layout-edit")?.remove(); });

describe("a 1-shot init", () => {
  it("applies everything it carries before ready() resolves", async () => {
    const { mini, root } = start(BUNDLE);
    await mini.ready();
    // No tick: this is the state the first frame is drawn with.
    expect(Object.fromEntries(root.props)).toEqual({
      "--sys-accent": "#0a63d6", "--accent": "#0a63d6", "--focus-ring": "#0a63d6", "--on-accent": "#ffffff", "--accent-fill": "#0a63d6",
      "--ground": "#07080c", "--r-md": "8px",
    });
    expect(Object.fromEntries(root.attrs)).toEqual({ "data-contrast": "more", "data-motion": "reduced", "data-frame-hidden": "" });
    expect(root.dataset.packField).toBe("bottom");
    expect(mini.sidebarVisible).toBe(false);
    expect(mini.audience).toMatchObject({ locked: true, presenting: false, widgetsWhenLocked: "hide" });
    expect(mini.eventsConnected).toBe(true);
    expect(lifecycleState()).toBe("hidden");
    expect(styleCss()).toContain(`html [data-mini-region="header"]{padding-top:4px!important}`);
  });

  it("marks Motion off from the bundle, and a later bundle without it clears the mark", async () => {
    const a = start({ motion: "reduced", off: true });
    await a.mini.ready();
    expect(a.root.attrs.get("data-motion")).toBe("reduced");
    expect(a.root.attrs.has("data-motion-off")).toBe(true);
    const b = start({ motion: "reduced" });
    b.root.attrs.set("data-motion-off", "");
    await b.mini.ready();
    expect(b.root.attrs.has("data-motion-off")).toBe(false);
  });

  it("hands packLook to applyPack, and a bundle without it sets no look", async () => {
    const a = start({ packTokens: { ground: "#07080c" }, packLook: { c: { "btn-r": "12px" }, m: ["soft"] } });
    await a.mini.ready();
    expect(a.root.props.get("--c-btn-r")).toBe("12px");
    expect(a.root.attrs.get("data-look")).toBe("soft");
    const b = start({ packTokens: { ground: "#07080c" } });
    await b.mini.ready();
    expect([...b.root.props.keys()]).toEqual(["--ground"]);
    expect(b.root.attrs.has("data-look")).toBe(false);
  });

  it("raises the matching events one task later, for a listener added before ready() or right after it", async () => {
    const { mini } = start(BUNDLE);
    const got: string[] = [];
    mini.on("visibility", (v) => got.push(`visibility:${v}`));
    const off = onLifecycle((i) => got.push(`lifecycle:${i.state}`), quietWindow());
    await mini.ready();
    mini.on("sidebar", (s) => got.push(`sidebar:${s.visible}`));
    mini.on("audience", (a) => got.push(`audience:${a.locked}`));
    expect(got).toEqual([]);
    await tick();
    expect(got.sort()).toEqual(["audience:true", "lifecycle:hidden", "sidebar:false", "visibility:false"]);
    off();
  });

  it("still takes every separate message afterwards", async () => {
    const { mini, shell, root } = start(BUNDLE);
    await mini.ready();
    await tick();
    const got: string[] = [];
    mini.on("visibility", (v) => got.push(`visibility:${v}`));
    mini.on("sidebar", (s) => got.push(`sidebar:${s.visible}`));
    mini.on("audience", (a) => got.push(`audience:${a.locked}`));
    shell.send({ type: "accent", accent: null });
    shell.send({ type: "contrast", contrast: null });
    shell.send({ type: "pack", tokens: { ink: "#e1e5ee" }, layout: null });
    shell.send({ type: "sidebar", visible: true });
    shell.send({ type: "audience", audience: { locked: false } });
    shell.send({ type: "visibility", visible: true });
    shell.send({ type: "events.status", connected: false });
    shell.send({ type: "layoutEdit.apply", overrides: {} });
    await tick();
    expect(Object.fromEntries(root.props)).toEqual({ "--ink": "#e1e5ee" });
    expect(root.attrs.has("data-contrast")).toBe(false);
    expect("packField" in root.dataset).toBe(false);
    expect(mini.sidebarVisible).toBe(true);
    expect(mini.audience.locked).toBe(false);
    expect(mini.eventsConnected).toBe(false);
    expect(styleCss()).toBeNull();
    expect(got).toEqual(["sidebar:true", "audience:false", "visibility:true"]);
  });

  it("does not undo a change the shell posts before the events go out", async () => {
    const { mini, shell } = start(BUNDLE);
    const got: boolean[] = [];
    mini.on("sidebar", (s) => got.push(s.visible));
    await mini.ready();
    shell.send({ type: "sidebar", visible: true });
    await tick();
    expect(mini.sidebarVisible).toBe(true);
    expect(got.at(-1)).toBe(true);
  });

  it("changes nothing when the shell bundles nothing (an older shell), and its messages work as before", async () => {
    const { mini, shell, root } = start();
    const got: string[] = [];
    for (const e of ["visibility", "sidebar", "audience"] as const) mini.on(e, () => got.push(e));
    const off = onLifecycle(() => got.push("lifecycle"), quietWindow());
    await mini.ready();
    await tick();
    expect(root.props.size).toBe(0);
    expect(root.attrs.size).toBe(0);
    expect(mini.sidebarVisible).toBe(true);
    expect(mini.audience).toEqual({});
    expect(mini.eventsConnected).toBe(false);
    expect(lifecycleState()).toBe("active");
    expect(styleCss()).toBeNull();
    expect(got).toEqual([]);
    shell.send({ type: "accent", accent: "#0a63d6" });
    shell.send({ type: "sidebar", visible: false });
    await tick();
    expect(root.props.get("--accent")).toBe("#0a63d6");
    expect(got).toEqual(["sidebar"]);
    off();
  });

  it("ignores a bundled value its own message would ignore", async () => {
    const { mini, root } = start({
      accent: "red; background: url(x)", contrast: "less", packTokens: "nope", packLayout: { field: "bottom" }, sidebarVisible: "no",
      audience: "nope", visible: 0, eventsConnected: "yes", lifecycle: "asleep", motion: "fast", layoutOverrides: "nope",
    });
    const got: string[] = [];
    for (const e of ["visibility", "sidebar", "audience"] as const) mini.on(e, () => got.push(e));
    await mini.ready();
    await tick();
    expect(root.props.size).toBe(0);
    expect(root.attrs.size).toBe(0);
    expect("packField" in root.dataset).toBe(false);
    expect(mini.sidebarVisible).toBe(true);
    expect(mini.audience).toEqual({});
    expect(lifecycleState()).toBe("active");
    expect(styleCss()).toBeNull();
    expect(got).toEqual([]);
  });

  it("takes a system accent and system motion as a reset", async () => {
    const { mini, root } = start({ accent: null, contrast: null, packTokens: null, motion: "system", visible: true });
    root.props.set("--accent", "#123456");
    root.attrs.set("data-motion", "reduced");
    await mini.ready();
    expect(root.props.has("--accent")).toBe(false);
    expect(root.attrs.size).toBe(0);
  });
});
