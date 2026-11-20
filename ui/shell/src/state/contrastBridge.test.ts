// @vitest-environment happy-dom
// Increase contrast and per-app looks reach app frames (CONTRACT § 5 `contrast`, `accent`; docs/design/quick-style/DESIGN.md):
// each frame hears its app's effective value, after `init` and on every change of the global choice or the app's override, in
// every mix of versions. Nothing above the transport is mocked: the real shell bridge and store effects run against fake
// frames, one of them a real SDK.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMini } from "@mini/sdk";
import { markReady, post, registerFrame } from "../frame/bridge";
import { ACCENTS, accentPref, contrastPref, setAppearanceDepsForTests } from "./appearance";
import { appLooks, resetAppLook, setAppLook } from "./appLooks";
import { themePref } from "./store";

const HOST = "http://127.0.0.1:7410";
const tick = () => new Promise((r) => setTimeout(r, 0));
const regs: { unregister(): void }[] = [];
const pink = ACCENTS.find((a) => a.id === "pink")!;
const red = ACCENTS.find((a) => a.id === "red")!;

/** A frame that records what the shell posts (an old app: it knows nothing of `contrast`). */
function recorder(appId = "dev.old.app", itemId = appId) {
  const got: Record<string, unknown>[] = [];
  const win = { postMessage: (m: Record<string, unknown>) => { got.push(m); } } as unknown as Window;
  const r = registerFrame({ itemId, appId, win, hostOrigin: HOST, handler: () => {} });
  regs.push(r);
  markReady(r.ctx);
  return { got, ctx: r.ctx, of: (t: string) => got.filter((m) => m.type === t) };
}

/** A frame running the real SDK, answered the way AppFrame answers. */
async function sdkFrame(appId = "dev.test.app") {
  const appListeners = new Set<(d: unknown, fromParent: boolean) => void>();
  const attrs = new Map<string, string>();
  const props = new Map<string, string>();
  const root = {
    classList: { toggle: () => {} },
    style: { setProperty: (k: string, v: string) => { props.set(k, v); }, removeProperty: (k: string) => props.delete(k) },
    setAttribute: (k: string, v: string) => { attrs.set(k, v); }, removeAttribute: (k: string) => { attrs.delete(k); },
  };
  const win = { postMessage: (m: unknown) => { queueMicrotask(() => appListeners.forEach((cb) => cb(m, true))); } } as unknown as Window;
  const init = { hostUrl: HOST, token: "tok_0123456789abcdef", app: { id: appId, version: "1.0.0" }, view: { id: "main", instance: "i1", slot: "pane" }, context: { workspace: "local:ws" }, settings: {}, theme: "light" };
  const r = registerFrame({
    itemId: `sdk-${appId}`, appId, win, hostOrigin: HOST,
    handler: (msg) => { if (msg.type === "hello") { post(r.ctx, { type: "init", ...init }); markReady(r.ctx); } },
  });
  regs.push(r);
  const mini = createMini({
    bridge: {
      parent: { postMessage: (m) => { window.dispatchEvent(new MessageEvent("message", { data: m, source: win as unknown as MessageEventSource, origin: "null" })); } },
      isTop: false,
      listen: (cb) => { appListeners.add(cb); return () => { appListeners.delete(cb); }; },
    },
    fetch: async () => new Response("{}"),
    root,
  });
  await mini.ready();
  await tick();
  return { mini, attrs, props };
}

beforeEach(() => { setAppearanceDepsForTests({ save: async () => ({}) }); themePref.value = "light"; accentPref.value = "system"; contrastPref.value = "system"; appLooks.value = {}; });
afterEach(() => { regs.splice(0).forEach((r) => r.unregister()); accentPref.value = "system"; contrastPref.value = "system"; appLooks.value = {}; themePref.value = "system"; });

describe("the shell posts contrast", () => {
  it("on a change, once per change, and null back to System; nothing at start for System", () => {
    const f = recorder();
    expect(f.of("contrast")).toEqual([]);
    contrastPref.value = "more";
    expect(f.of("contrast")).toEqual([{ mini: 1, type: "contrast", contrast: "more" }]);
    themePref.value = "dark"; // the theme does not change contrast
    accentPref.value = "green";
    expect(f.of("contrast")).toHaveLength(1);
    contrastPref.value = "system";
    expect(f.of("contrast").at(-1)).toEqual({ mini: 1, type: "contrast", contrast: null });
  });

  it("to a new document right after init when it is on, and again after a reload", () => {
    contrastPref.value = "more";
    const f = recorder();
    expect(f.of("contrast")).toEqual([{ mini: 1, type: "contrast", contrast: "more" }]);
    markReady(f.ctx); // a reload: a new document starts from nothing
    expect(f.of("contrast")).toHaveLength(2);
  });

  it("an old app: theme and accent are unchanged, contrast is a message of its own", () => {
    const f = recorder();
    contrastPref.value = "more";
    themePref.value = "dark";
    expect(f.of("theme").at(-1)).toEqual({ mini: 1, type: "theme", theme: "dark" });
    expect(f.of("accent")).toEqual([]);
  });

  it("never to a frame without its init", () => {
    const got: unknown[] = [];
    regs.push(registerFrame({ itemId: "loading", appId: "dev.x.app", win: { postMessage: (m: unknown) => got.push(m) } as unknown as Window, hostOrigin: HOST, handler: () => {} }));
    contrastPref.value = "more";
    setAppLook("dev.x.app", { accent: "pink" });
    expect(got).toEqual([]);
  });
});

describe("per-app looks reach only that app's frames", () => {
  it("an override is sent to the app, re-sent on its change and on the global's, and Reset falls back to the global", () => {
    const notes = recorder("dev.mini.notes");
    const other = recorder("dev.mini.mail");
    setAppLook("dev.mini.notes", { accent: "pink", contrast: "more" });
    expect(notes.of("accent")).toEqual([{ mini: 1, type: "accent", accent: pink.light, onAccent: "#ffffff" }]);
    expect(notes.of("contrast")).toEqual([{ mini: 1, type: "contrast", contrast: "more" }]);
    expect(other.got.filter((m) => m.type === "accent" || m.type === "contrast")).toEqual([]);

    accentPref.value = "red"; // the global: the other app follows, notes keeps pink
    expect(other.of("accent").at(-1)).toMatchObject({ accent: red.light });
    expect(notes.of("accent")).toHaveLength(1);
    themePref.value = "dark"; // the theme: each its own colour
    expect(notes.of("accent").at(-1)).toMatchObject({ accent: pink.dark });
    expect(other.of("accent").at(-1)).toMatchObject({ accent: red.dark });

    setAppLook("dev.mini.notes", { contrast: "system" }); // "System" for this app even if the global is on
    contrastPref.value = "more";
    expect(notes.of("contrast").at(-1)).toEqual({ mini: 1, type: "contrast", contrast: null });
    expect(other.of("contrast").at(-1)).toEqual({ mini: 1, type: "contrast", contrast: "more" });

    resetAppLook("dev.mini.notes");
    expect(notes.of("accent").at(-1)).toMatchObject({ accent: red.dark });
    expect(notes.of("contrast").at(-1)).toEqual({ mini: 1, type: "contrast", contrast: "more" });
  });

  it("a frame opened later gets its app's look after init", () => {
    setAppLook("dev.mini.notes", { accent: "pink" });
    const f = recorder("dev.mini.notes");
    expect(f.of("accent")).toEqual([{ mini: 1, type: "accent", accent: pink.light, onAccent: "#ffffff" }]);
    expect(f.of("contrast")).toEqual([]);
  });

  it("an override for an app that is not open (or no longer installed) posts nothing", () => {
    const f = recorder("dev.mini.mail");
    setAppLook("dev.gone.app", { accent: "pink", contrast: "more" });
    expect(f.got.filter((m) => m.type === "accent" || m.type === "contrast")).toEqual([]);
  });
});

describe("a new app (the real SDK) on the new shell", () => {
  it("gets contrast and its own accent right after init and follows changes", async () => {
    contrastPref.value = "more";
    setAppLook("dev.test.app", { accent: "pink" });
    const { attrs, props } = await sdkFrame();
    expect(attrs.get("data-contrast")).toBe("more");
    expect(props.get("--accent")).toBe(pink.light);
    setAppLook("dev.test.app", { contrast: "system" });
    await tick();
    expect(attrs.has("data-contrast")).toBe(false);
    resetAppLook("dev.test.app");
    await tick();
    expect(attrs.get("data-contrast")).toBe("more");
    expect(props.size).toBe(0);
  });

  it("with everything at System nothing is written", async () => {
    const { mini, attrs, props } = await sdkFrame();
    expect(mini.theme).toBe("light");
    expect(attrs.size).toBe(0);
    expect(props.size).toBe(0);
  });
});
