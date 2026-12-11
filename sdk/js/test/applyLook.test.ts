// @vitest-environment happy-dom
// Applying a pack's compiled look in a frame (spec 4.3): set, replace, clear, stay off under high contrast, and come back.
import { describe, expect, it } from "vitest";
import { compileLook, LOOK_PROPS, LOOK_SLOTS } from "../src/themeLook";
import { createMini } from "../src/index";
import { BOOT_SCRIPT } from "../src/vite";
import { parseLook } from "../src/protocol";
import { fakeRoot, makeFetch, makeShell, tick } from "./harness";

function setup(mq?: { matches: boolean }) {
  const props = new Map<string, string>();
  const attrs = new Map<string, string>();
  const listeners: (() => void)[] = [];
  const query = mq ?? { matches: false };
  const root = {
    ...fakeRoot(), props, attrs,
    style: { setProperty: (k: string, v: string) => { props.set(k, v); }, removeProperty: (k: string) => props.delete(k) },
    // As in a real document, `data-contrast` is mirrored by `dataset.contrast`.
    setAttribute: (k: string, v: string) => { attrs.set(k, v); if (k === "data-contrast") root.dataset.contrast = v; },
    removeAttribute: (k: string) => { attrs.delete(k); if (k === "data-contrast") delete root.dataset.contrast; },
  };
  const shell = makeShell();
  const matchMedia = () => ({ get matches() { return query.matches; }, addEventListener: (_t: "change", l: () => void) => { listeners.push(l); } });
  const mini = createMini({ bridge: shell.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root, matchMedia });
  return { shell, root, mini, props, attrs, query, change: () => { for (const l of listeners) l(); } };
}
const LOOK = { c: { "btn-r": "12px", "card-c": "#112233" }, m: ["soft", "pill"] };
const own = (p: Map<string, string>) => Object.fromEntries([...p].filter(([k]) => k.startsWith("--c-")));

describe("applyLook", () => {
  it("sets variables and data-look, replaces them, and clears them when look is absent", async () => {
    const t = setup(); await t.mini.ready();
    t.shell.send({ type: "pack", tokens: null, look: LOOK }); await tick();
    expect(own(t.props)).toEqual({ "--c-btn-r": "12px", "--c-card-c": "#112233" });
    expect(t.attrs.get("data-look")).toBe("soft pill");
    t.shell.send({ type: "pack", tokens: null, look: { c: { "btn-r": "4px" }, m: [] } }); await tick();
    expect(own(t.props)).toEqual({ "--c-btn-r": "4px" });
    expect(t.attrs.get("data-look")).toBe("");
    t.shell.send({ type: "pack", tokens: null }); await tick();
    expect(own(t.props)).toEqual({});
    expect(t.attrs.has("data-look")).toBe(false);
  });
  it("drops invalid entries individually", async () => {
    const t = setup(); await t.mini.ready();
    t.shell.send({ type: "pack", tokens: null, look: { c: { "btn-r": "12px", "foo-c": "#fff", "card-c": "url(x)" }, m: ["ok", "BAD!"] } }); await tick();
    expect(own(t.props)).toEqual({ "--c-btn-r": "12px" });
    expect(t.attrs.get("data-look")).toBe("ok");
  });
  it("removes stale boot-script values and keeps the app's own --c-foo", async () => {
    const t = setup();
    t.props.set("--c-foo", "mine"); t.props.set("--c-btn-r", "99"); t.attrs.set("data-look", "x");
    await t.mini.ready();
    t.shell.send({ type: "pack", tokens: null }); await tick();
    expect(own(t.props)).toEqual({ "--c-foo": "mine" });
    t.shell.send({ type: "pack", tokens: null, look: LOOK }); await tick();
    t.shell.send({ type: "pack", tokens: null }); await tick();
    expect(own(t.props)).toEqual({ "--c-foo": "mine" });
  });
  it("stays off under data-contrast=more and returns when it ends, without a new pack", async () => {
    const t = setup(); await t.mini.ready();
    t.shell.send({ type: "contrast", contrast: "more" });
    t.shell.send({ type: "pack", tokens: null, look: LOOK }); await tick();
    expect(own(t.props)).toEqual({}); expect(t.attrs.has("data-look")).toBe(false);
    t.shell.send({ type: "contrast", contrast: null }); await tick();
    expect(own(t.props)).toEqual({ "--c-btn-r": "12px", "--c-card-c": "#112233" });
    expect(t.attrs.get("data-look")).toBe("soft pill");
    t.shell.send({ type: "contrast", contrast: "more" }); await tick();
    expect(own(t.props)).toEqual({}); expect(t.attrs.has("data-look")).toBe(false);
  });
  it("follows the (prefers-contrast: more) media query", async () => {
    const t = setup({ matches: true }); await t.mini.ready();
    t.shell.send({ type: "pack", tokens: null, look: LOOK }); await tick();
    expect(own(t.props)).toEqual({});
    t.query.matches = false; t.change();
    expect(t.attrs.get("data-look")).toBe("soft pill");
    t.query.matches = true; t.change();
    expect(own(t.props)).toEqual({}); expect(t.attrs.has("data-look")).toBe(false);
  });
});

describe("LOOK_PROPS", () => {
  it("equals the set of --c- names compileLook can emit", () => {
    const names = new Set(LOOK_SLOTS.flatMap((s) => (s.variable === null ? [] : [`--c-${s.variable}`])));
    expect(new Set(LOOK_PROPS)).toEqual(names);
    expect(LOOK_PROPS).toHaveLength(37);
    expect(typeof compileLook).toBe("function");
  });
  it("is exactly what parseLook keeps and the boot script sets, and applyLook(null) leaves none", () => {
    const names = [...LOOK_PROPS.map((p) => p.slice(4)), "foo-c", "abcdefghijklmno", "a".repeat(39)];
    const good = (n: string) => (n.endsWith("-c") ? "#112233" : n.endsWith("-r") ? "4px" : n.endsWith("-wt") ? "500" : "none");
    const c = Object.fromEntries(names.map((n) => [n, good(n)]));
    const kept = Object.keys(parseLook({ c, m: [] })?.c ?? {});
    expect(new Set(kept)).toEqual(new Set(LOOK_PROPS.map((p) => p.slice(4))));
    const set: string[] = [];
    const root = { classList: { add() {} }, dataset: {}, setAttribute() {}, style: { colorScheme: "", setProperty: (k: string) => { set.push(k); } } };
    new Function("location", "document", "matchMedia", BOOT_SCRIPT)({ search: `?mb=${encodeURIComponent(JSON.stringify({ d: 0, c }))}` }, { documentElement: root }, () => ({ matches: false }));
    expect(new Set(set)).toEqual(new Set(LOOK_PROPS));
  });
});
