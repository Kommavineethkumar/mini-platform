// @vitest-environment happy-dom
// The accent reaches app frames (CONTRACT § 5 `accent`, docs/design/quick-style/DESIGN.md): the shell posts its colour for the
// resolved theme on a change of either and to each new document after `init`, in every mix of versions. Nothing above the
// transport is mocked: the real shell bridge and store effects run against fake frames, one of them a real SDK.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMini } from "@mini/sdk";
import { markReady, post, registerFrame } from "../frame/bridge";
import { ACCENTS, accentFor, accentPref, setAppearanceDepsForTests } from "./appearance";
import { themePref } from "./store";

const HOST = "http://127.0.0.1:7410";
const tick = () => new Promise((r) => setTimeout(r, 0));
const regs: { unregister(): void }[] = [];
const INIT = { hostUrl: HOST, token: "tok_0123456789abcdef", app: { id: "dev.test.app", version: "1.0.0" }, view: { id: "main", instance: "i1", slot: "pane" }, context: { workspace: "local:ws" }, settings: {} };

/** A frame that records what the shell posts (an old app: it knows nothing of `accent`). */
function recorder(itemId = "old") {
  const got: Record<string, unknown>[] = [];
  const win = { postMessage: (m: Record<string, unknown>) => { got.push(m); } } as unknown as Window;
  const r = registerFrame({ itemId, appId: "dev.old.app", win, hostOrigin: HOST, handler: () => {} });
  regs.push(r);
  markReady(r.ctx);
  return { got, ctx: r.ctx, of: (t: string) => got.filter((m) => m.type === t) };
}

/** A frame running the real SDK: the shell answers its `hello` with `init` the way AppFrame does, then marks it ready. */
async function sdkFrame() {
  const appListeners = new Set<(d: unknown, fromParent: boolean) => void>();
  const props = new Map<string, string>();
  const root = { classList: { toggle: () => {} }, style: { setProperty: (k: string, v: string) => { props.set(k, v); }, removeProperty: (k: string) => props.delete(k) } };
  const win = { postMessage: (m: unknown) => { queueMicrotask(() => appListeners.forEach((cb) => cb(m, true))); } } as unknown as Window;
  const r = registerFrame({
    itemId: "sdk", appId: "dev.test.app", win, hostOrigin: HOST,
    handler: (msg) => { if (msg.type === "hello") { post(r.ctx, { type: "init", ...INIT, theme: "light" }); markReady(r.ctx); } },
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
  return { mini, props };
}

const pink = ACCENTS.find((a) => a.id === "pink")!;
beforeEach(() => { setAppearanceDepsForTests({ save: async () => ({}) }); themePref.value = "light"; accentPref.value = "system"; });
afterEach(() => { regs.splice(0).forEach((r) => r.unregister()); accentPref.value = "system"; themePref.value = "system"; vi.restoreAllMocks(); });

describe("accentFor", () => {
  it("is the table's colour for the theme with white on it, or null for System", () => {
    expect(accentFor("pink", "light")).toEqual({ accent: pink.light, onAccent: "#ffffff" });
    expect(accentFor("pink", "dark")).toEqual({ accent: pink.dark, onAccent: "#ffffff" });
    expect(accentFor("system", "dark")).toEqual({ accent: null });
    expect(accentFor("teal" as never, "light")).toEqual({ accent: null });
  });
});

describe("the shell posts the accent", () => {
  it("on an accent change and on a theme change, once per change, and null back to System", () => {
    const f = recorder();
    accentPref.value = "pink";
    expect(f.of("accent")).toEqual([{ mini: 1, type: "accent", accent: pink.light, onAccent: "#ffffff" }]);
    themePref.value = "dark";
    expect(f.of("accent").at(-1)).toEqual({ mini: 1, type: "accent", accent: pink.dark, onAccent: "#ffffff" });
    accentPref.value = "pink"; // no change: nothing new
    expect(f.of("accent")).toHaveLength(2);
    accentPref.value = "system";
    expect(f.of("accent").at(-1)).toEqual({ mini: 1, type: "accent", accent: null });
  });

  it("an old app: the theme message is unchanged, and the accent is a message of its own it can ignore", () => {
    const f = recorder();
    accentPref.value = "green";
    themePref.value = "dark";
    expect(f.of("theme").at(-1)).toEqual({ mini: 1, type: "theme", theme: "dark" });
  });

  it("only to frames that have their init", () => {
    const got: unknown[] = [];
    const r = registerFrame({ itemId: "loading", appId: "x", win: { postMessage: (m: unknown) => got.push(m) } as unknown as Window, hostOrigin: HOST, handler: () => {} });
    regs.push(r);
    accentPref.value = "violet";
    expect(got).toEqual([]);
  });
});

describe("a new app (the real SDK) on the new shell", () => {
  it("gets the accent right after init, follows changes, and drops it for System", async () => {
    accentPref.value = "pink";
    const { props } = await sdkFrame();
    expect(props.get("--accent")).toBe(pink.light);
    expect(props.get("--sys-accent")).toBe(pink.light);
    expect(props.get("--on-accent")).toBe("#ffffff");
    themePref.value = "dark";
    await tick();
    expect(props.get("--accent")).toBe(pink.dark);
    accentPref.value = "system";
    await tick();
    expect(props.size).toBe(0);
  });

  it("with System chosen, nothing is posted at start and the app keeps the kit's accent", async () => {
    const { mini, props } = await sdkFrame();
    expect(mini.theme).toBe("light");
    expect(props.size).toBe(0);
  });
});
