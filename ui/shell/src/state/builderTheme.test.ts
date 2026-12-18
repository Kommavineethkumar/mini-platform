// @vitest-environment happy-dom
// The Builder can hand Mini a theme it made: added, chosen, said out loud with an Undo. Only the Builder's own frame may ask.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apps, layout, toasts } from "./store";
import { BUILDER_APP } from "./builderHook";
import { reloadThemePacksForTests, setThemePack, themePackPref, userPacks } from "./themePack";

const tokens = (dark: boolean) => dark
  ? { ground: "#10141c", raised: "#171d28", field: "#0c1018", wash: "#1d2532", hair: "#2a3445", ink: "#eef2f8", muted: "#aab4c4", faint: "#8792a5", accent: "#7fc4ff", "on-accent": "#06121f", find: "#ffd866", "on-find": "#1a1400" }
  : { ground: "#f6f8fb", raised: "#ffffff", field: "#eef2f7", wash: "#e4eaf2", hair: "#ced7e3", ink: "#141a24", muted: "#4a5568", faint: "#5d6b80", accent: "#0b5cad", "on-accent": "#ffffff", find: "#ffd866", "on-find": "#1a1400" };
const PACK = { kind: "pack", theme: { id: "my-ocean", name: "Ocean", material: "solid", radius: 1, tokens: { light: tokens(false), dark: tokens(true) } } };

const app = { id: BUILDER_APP, enabled: true, scope: { kind: "local" }, manifest: { name: "Builder", category: "developer", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: "Builder", slots: ["pane"] }] } } as never;
let frameWin: Window; let post: ReturnType<typeof vi.fn>;

const send = (data: unknown, source: unknown = frameWin) => { window.dispatchEvent(Object.assign(new MessageEvent("message", { data }), { source })); };

beforeEach(() => {
  localStorage.clear(); reloadThemePacksForTests(); toasts.value = [];
  apps.value = [app]; layout.value = { mode: 1, items: [{ id: "i1", appId: BUILDER_APP }] } as never;
  const f = document.createElement("iframe"); f.dataset.item = "i1"; document.body.append(f);
  post = vi.fn(); frameWin = { postMessage: post } as never; Object.defineProperty(f, "contentWindow", { value: frameWin });
});
afterEach(() => { document.body.innerHTML = ""; apps.value = []; layout.value = { mode: 1, items: [] }; localStorage.clear(); reloadThemePacksForTests(); });

describe("mini.builder.theme", () => {
  it("adds the theme, chooses it, replies ok and says so with an Undo", () => {
    setThemePack(null);
    send({ type: "mini.builder.theme", pack: PACK });
    expect(userPacks.value.map((p) => p.id)).toEqual(["my-ocean"]);
    expect(themePackPref.value).toBe("my-ocean");
    expect(post).toHaveBeenCalledWith({ type: "mini.builder.theme.result", ok: true, name: "Ocean" }, "*");
    const t = toasts.value.at(-1)!;
    expect(t.text).toBe("Builder switched Mini to \u201cOcean\u201d");
    t.onAction!();
    expect(themePackPref.value).toBeNull();
  });
  it("ignores a message from any other window", () => {
    send({ type: "mini.builder.theme", pack: PACK }, window);
    expect(userPacks.value).toEqual([]); expect(themePackPref.value).toBeNull(); expect(post).not.toHaveBeenCalled();
  });
  it("replies with one plain sentence and changes nothing for a theme it cannot read", () => {
    send({ type: "mini.builder.theme", pack: { kind: "pack", theme: { id: "bad", name: "Bad" } } });
    expect(userPacks.value).toEqual([]); expect(themePackPref.value).toBeNull();
    const r = post.mock.calls[0][0];
    expect(r).toMatchObject({ type: "mini.builder.theme.result", ok: false });
    expect(r.error).toMatch(/^[^{}\[\]$.]*\.$/);
    expect(toasts.value).toEqual([]);
  });
  it("refuses a theme over 64 KiB", () => {
    send({ type: "mini.builder.theme", pack: { ...PACK, pad: "x".repeat(70 * 1024) } });
    expect(post.mock.calls[0][0]).toMatchObject({ ok: false }); expect(userPacks.value).toEqual([]);
  });
});
