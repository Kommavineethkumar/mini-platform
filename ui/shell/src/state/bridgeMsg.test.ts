import { describe, expect, it } from "vitest";
import { parseAppMessage } from "./bridgeMsg";

const win = {};
const ev = (data: unknown, over: Partial<{ source: unknown; origin: string }> = {}) => ({ data, source: win, origin: "null", ...over });
const ok = (data: unknown) => parseAppMessage(ev(data), win, "http://127.0.0.1:7410");

describe("bridge message validation", () => {
  it("accepts only the frame we created", () => {
    expect(parseAppMessage(ev({ mini: 1, type: "hello" }, { source: {} }), win)).toBeNull();
    expect(parseAppMessage(ev({ mini: 1, type: "hello" }, { source: null }), null)).toBeNull();
    expect(ok({ mini: 1, type: "hello" })).toEqual({ type: "hello", id: undefined });
  });
  it("requires the mini:1 marker", () => {
    expect(ok({ type: "hello" })).toBeNull();
    expect(ok({ mini: 2, type: "hello" })).toBeNull();
    expect(ok({ mini: "1", type: "hello" })).toBeNull();
    expect(ok("hello")).toBeNull();
    expect(ok(null)).toBeNull();
    expect(ok([1])).toBeNull();
  });
  it("checks the origin (sandbox 'null' or the host)", () => {
    expect(parseAppMessage(ev({ mini: 1, type: "focus" }, { origin: "https://evil.example" }), win, "http://127.0.0.1:7410")).toBeNull();
    expect(parseAppMessage(ev({ mini: 1, type: "focus" }, { origin: "http://127.0.0.1:7410" }), win, "http://127.0.0.1:7410")).toEqual({ type: "focus" });
  });
  it("drops unknown types and messages meant for the app", () => {
    expect(ok({ mini: 1, type: "nope" })).toBeNull();
    expect(ok({ mini: 1, type: "init", token: "x" })).toBeNull();
    expect(ok({ mini: 1, type: "theme", theme: "dark" })).toBeNull();
  });
  it("setTitle", () => {
    expect(ok({ mini: 1, type: "setTitle", title: "Docs", subtitle: "Browser" })).toEqual({ type: "setTitle", title: "Docs", subtitle: "Browser" });
    expect(ok({ mini: 1, type: "setTitle", title: 5 })).toBeNull();
    expect(ok({ mini: 1, type: "setTitle", title: "x".repeat(300) })).toBeNull();
    expect(ok({ mini: 1, type: "setTitle", title: "a", subtitle: 4 })).toBeNull();
  });
  it("island", () => {
    expect(ok({ mini: 1, type: "island", state: "working", text: "Run", progress: 0.3 })).toMatchObject({ type: "island", state: "working", progress: 0.3 });
    expect(ok({ mini: 1, type: "island", state: "rest" })).toMatchObject({ text: "" });
    expect(ok({ mini: 1, type: "island", text: "x" })).toBeNull();
  });
  it("openView", () => {
    expect(ok({ mini: 1, type: "openView", view: "main", slot: "dock", params: { a: 1 } })).toMatchObject({ view: "main", slot: "dock" });
    expect(ok({ mini: 1, type: "openView" })).toBeNull();
    expect(ok({ mini: 1, type: "openView", view: "m", slot: "floating" })).toBeNull();
    expect(ok({ mini: 1, type: "openView", view: "m", app: 3 })).toBeNull();
    // A cross-context open: `context` must be an object with a non-empty workspace (CONTRACT § 5).
    const ctx = { account: "acct_1", org: "org_b", workspace: "acct_1/ws_b", project: "prj_1" };
    expect(ok({ mini: 1, type: "openView", app: "dev.mini.teamboard", view: "main", context: ctx })).toMatchObject({ context: ctx });
    expect(ok({ mini: 1, type: "openView", view: "m", context: { workspace: " local:ws_1 ", project: "" } })).toMatchObject({ context: { workspace: "local:ws_1" } });
    expect(ok({ mini: 1, type: "openView", view: "m" })).not.toHaveProperty("context");
    for (const bad of ["acct_1/ws_b", { workspace: "" }, { workspace: 3 }, { org: "org_b" }, [], { workspace: "w", account: 7 }]) {
      expect(ok({ mini: 1, type: "openView", view: "m", context: bad })).toBeNull();
    }
  });
  it("toast", () => {
    expect(ok({ mini: 1, type: "toast", text: "Saved", action: "Undo" })).toEqual({ type: "toast", text: "Saved", action: "Undo" });
    expect(ok({ mini: 1, type: "toast", text: "" })).toBeNull();
    expect(ok({ mini: 1, type: "toast", text: "x", action: 1 })).toBeNull();
  });
  it("contextMenu", () => {
    const m = ok({ mini: 1, type: "contextMenu", id: "7", x: 4, y: 9, items: [{ label: "Copy", id: "copy" }, { separator: true }, { label: "Delete", danger: true }] });
    expect(m).toMatchObject({ type: "contextMenu", id: "7", x: 4, y: 9 });
    expect((m as any).items.map((i: any) => i.id)).toEqual(["copy", "sep1", "2"]);
    expect(ok({ mini: 1, type: "contextMenu", items: "x" })).toBeNull();
    expect(ok({ mini: 1, type: "contextMenu", items: [{ nolabel: 1 }] })).toBeNull();
    expect(ok({ mini: 1, type: "contextMenu", items: Array.from({ length: 31 }, () => ({ label: "a" })) })).toBeNull();
  });
  it("commandResult needs a reply id", () => {
    expect(ok({ mini: 1, type: "commandResult", re: "c1", output: { a: 1 } })).toMatchObject({ re: "c1", output: { a: 1 } });
    expect(ok({ mini: 1, type: "commandResult", re: "c1", error: { code: "x", message: "bad" } })).toMatchObject({ error: { code: "x", message: "bad" } });
    expect(ok({ mini: 1, type: "commandResult" })).toBeNull();
  });
  it("rejects oversized or non-string ids", () => {
    expect(ok({ mini: 1, type: "requestRect", id: 5 })).toBeNull();
    expect(ok({ mini: 1, type: "requestRect", id: "r1" })).toEqual({ type: "requestRect", id: "r1" });
  });
});

describe("island and link messages (one dispatcher for the shell, PL-22)", () => {
  it("validates island.mode, island.dock, island.act and island.start", () => {
    expect(ok({ mini: 1, type: "island.mode", mode: "bogus" })).toBeNull();
    expect(ok({ mini: 1, type: "island.mode", id: "", mode: "bar" })).toBeNull();
    expect(ok({ mini: 1, type: "island.dock", w: "x", h: 3 })).toBeNull();
    expect(ok({ mini: 1, type: "island.dock", w: 99999, h: -5 })).toEqual({ type: "island.dock", w: 560, h: 0 });
    expect(ok({ mini: 1, type: "island.act", op: "", key: "k" })).toBeNull();
    expect(ok({ mini: 1, type: "island.act", op: "tap", key: "k", action: 5 })).toBeNull();
    expect(ok({ mini: 1, type: "island.act", op: "tap", key: "k", action: "pause" })).toEqual({ type: "island.act", op: "tap", key: "k", action: "pause" });
    expect(ok({ mini: 1, type: "island.start" })).toEqual({ type: "island.start" });
  });
  it("hands link.* to the link parser and drops malformed ones", () => {
    expect(ok({ mini: 1, type: "link.hello", link: "island.activities", role: "provider", version: "1.0.0", features: ["compact"] }))
      .toMatchObject({ type: "link.hello", role: "provider" });
    expect(ok({ mini: 1, type: "link.hello", link: "island.activities", role: "nobody" })).toBeNull();
    expect(ok({ mini: 1, type: "link.call", link: "island.activities", id: "", name: "x" })).toBeNull();
    expect(ok({ mini: 1, type: "link.publish", link: "island.activities", kind: "other", data: 1 })).toBeNull();
  });
  it("widget suggestions (AK10): an id, a widget and words; nothing else gets through", () => {
    expect(ok({ mini: 1, type: "widgets.suggest", id: "s1", widget: "recent", reason: "Try it", until: 1e12, level: "glance" })).toEqual({ type: "widgets.suggest", id: "s1", widget: "recent", reason: "Try it", until: 1e12, level: "glance" });
    expect(ok({ mini: 1, type: "widgets.suggest", widget: "recent", reason: "Try it" })).toBeNull(); // no id: nobody to answer
    expect(ok({ mini: 1, type: "widgets.suggest", id: "s1", widget: "", reason: "x" })).toBeNull();
    expect(ok({ mini: 1, type: "widgets.suggest", id: "s1", widget: "w", reason: 5 })).toBeNull();
    expect(ok({ mini: 1, type: "widgets.suggest", id: "s1", widget: "w", reason: "x", until: "soon" })).toBeNull();
    expect(ok({ mini: 1, type: "widgets.suggest", id: "s1", widget: "w", reason: "x".repeat(401) })).toBeNull();
    expect(ok({ mini: 1, type: "suggestion.act", card: "app:a/w", op: "add" })).toEqual({ type: "suggestion.act", card: "app:a/w", op: "add" });
    expect(ok({ mini: 1, type: "suggestion.act", card: "app:a/w", op: "format-disk" })).toBeNull();
    expect(ok({ mini: 1, type: "suggestion.act", op: "add" })).toBeNull();
    expect(ok({ mini: 1, type: "suggestions.watch", visible: true })).toEqual({ type: "suggestions.watch", visible: true });
    expect(ok({ mini: 1, type: "suggestions.watch", visible: "yes" })).toBeNull();
    expect(ok({ mini: 1, type: "suggestions", cards: [] })).toBeNull(); // shell → app only
  });
});
