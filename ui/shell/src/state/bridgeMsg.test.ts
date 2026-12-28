import { describe, expect, it } from "vitest";
import type { ApprovalRequest } from "@mini/types";
import { ANNOUNCE_MAX, ANSWER_LIMITS, COLLAB_LOCAL_MAX, parseAppMessage, questionDecision, requestFrom, requestFromApp } from "./bridgeMsg";

const win = {};
const ev = (data: unknown, over: Partial<{ source: unknown; origin: string }> = {}) => ({ data, source: win, origin: "null", ...over });
const ok = (data: unknown) => parseAppMessage(ev(data), win, "http://127.0.0.1:7410");

describe("bridge message validation", () => {
  it("accepts a forwarded shell shortcut only by its reserved name", () => {
    expect(ok({ mini: 1, type: "shell.key", combo: "Mod+K" })).toEqual({ type: "shell.key", combo: "Mod+K" });
    expect(ok({ mini: 1, type: "shell.key", combo: "Mod+W" })).toBeNull();
    expect(ok({ mini: 1, type: "shell.hyper", code: "KeyS" })).toEqual({ type: "shell.hyper", code: "KeyS" });
    expect(ok({ mini: 1, type: "shell.hyper", code: "<b>" })).toBeNull();
    expect(ok({ mini: 1, type: "shell.key" })).toBeNull();
    // ⌘, may say where the frame's pointer points (Change it by pointing); a malformed point is dropped, the key is kept.
    const part = { id: "note-list", label: "Notes list", section: "settings", row: "sort", rect: { x: 0, y: 0, w: 240, h: 500 } };
    expect(ok({ mini: 1, type: "shell.key", combo: "Mod+,", point: { here: true, part } })).toEqual({ type: "shell.key", combo: "Mod+,", point: { here: true, part } });
    expect(ok({ mini: 1, type: "shell.key", combo: "Mod+,", point: { here: true, part: { ...part, section: "x" } } })).toEqual({ type: "shell.key", combo: "Mod+," });
    expect(ok({ mini: 1, type: "shell.key", combo: "Mod+K", point: { here: true, part } })).toEqual({ type: "shell.key", combo: "Mod+K" });
    expect(ok({ mini: 1, type: "shell.glide", act: "next" })).toEqual({ type: "shell.glide", act: "next" });
    expect(ok({ mini: 1, type: "shell.glide", act: "release", key: "Control" })).toEqual({ type: "shell.glide", act: "release" });
    expect(ok({ mini: 1, type: "shell.glide", act: "open" })).toBeNull();
    expect(ok({ mini: 1, type: "shell.glide" })).toBeNull();
    // Copy as call's ring: Escape or a press in a frame, the kind only; a position or a key sent along is dropped.
    expect(ok({ mini: 1, type: "shell.dismiss", by: "escape", key: "Escape" })).toEqual({ type: "shell.dismiss", by: "escape" });
    expect(ok({ mini: 1, type: "shell.dismiss", by: "press", x: 4, y: 5 })).toEqual({ type: "shell.dismiss", by: "press" });
    expect(ok({ mini: 1, type: "shell.dismiss", by: "key" })).toBeNull();
    expect(ok({ mini: 1, type: "shell.dismiss" })).toBeNull();
  });
  it("accepts a forwarded run key only as a short name: a default key or the name of a chord the person moved", () => {
    expect(ok({ mini: 1, type: "shell.run", key: "Alt+3" })).toEqual({ type: "shell.run", key: "Alt+3" });
    expect(ok({ mini: 1, type: "shell.run", key: "Mod+Shift+Y", code: "KeyY", ctrlKey: true })).toEqual({ type: "shell.run", key: "Mod+Shift+Y" });
    expect(ok({ mini: 1, type: "shell.run", key: "" })).toBeNull();
    expect(ok({ mini: 1, type: "shell.run", key: "x".repeat(41) })).toBeNull();
    expect(ok({ mini: 1, type: "shell.run", key: 3 })).toBeNull();
    expect(ok({ mini: 1, type: "shell.run" })).toBeNull();
  });
  it("accepts a forwarded lab key only by its name (the plan's, the Commons' and the desk's keys)", () => {
    expect(ok({ mini: 1, type: "shell.labkey", combo: "Mod+Shift+G" })).toEqual({ type: "shell.labkey", combo: "Mod+Shift+G" });
    expect(ok({ mini: 1, type: "shell.labkey", combo: "Mod+Shift+H", key: "h", code: "KeyH" })).toEqual({ type: "shell.labkey", combo: "Mod+Shift+H" });
    expect(ok({ mini: 1, type: "shell.labkey", combo: "Mod+Shift+D" })).toEqual({ type: "shell.labkey", combo: "Mod+Shift+D" });
    // A reserved combo is not a lab key, and a lab key is not a reserved combo.
    expect(ok({ mini: 1, type: "shell.labkey", combo: "Mod+K" })).toBeNull();
    expect(ok({ mini: 1, type: "shell.key", combo: "Mod+Shift+G" })).toBeNull();
    expect(ok({ mini: 1, type: "shell.labkey" })).toBeNull();
  });
  it("accepts Chrome on demand's activity by its kind alone (labs.chromeond)", () => {
    for (const act of ["type", "read", "f6", "alt"]) expect(ok({ mini: 1, type: "shell.busy", act })).toEqual({ type: "shell.busy", act });
    // Anything else the frame sends along is dropped: the kind is all the shell keeps.
    expect(ok({ mini: 1, type: "shell.busy", act: "type", key: "a", text: "secret" })).toEqual({ type: "shell.busy", act: "type" });
    expect(ok({ mini: 1, type: "shell.busy", act: "click" })).toBeNull();
    expect(ok({ mini: 1, type: "shell.busy" })).toBeNull();
  });
  it("accepts a pane or room swipe from a frame by its direction alone (labs.phoneshell, labs.tabletrooms)", () => {
    for (const dir of ["next", "prev"]) expect(ok({ mini: 1, type: "shell.swipe", dir })).toEqual({ type: "shell.swipe", dir });
    // Anything else the frame sends along is dropped: the direction is all the shell keeps.
    expect(ok({ mini: 1, type: "shell.swipe", dir: "next", x: 120, y: 300, target: "div.carousel" })).toEqual({ type: "shell.swipe", dir: "next" });
    for (const dir of ["left", "up", "", 1, null, ["next"]]) expect(ok({ mini: 1, type: "shell.swipe", dir })).toBeNull();
    expect(ok({ mini: 1, type: "shell.swipe" })).toBeNull();
  });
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
    expect(ok({ mini: 1, type: "accent", accent: "#ff0000" })).toBeNull(); // shell → app only: an app cannot set the shell's accent
    expect(ok({ mini: 1, type: "contrast", contrast: "more" })).toBeNull(); // nor its contrast
    expect(ok({ mini: 1, type: "pack", tokens: { ground: "#000000" } })).toBeNull(); // nor its theme pack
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
    // AGT-11: `undoName` words the shell's "Opened … in a pane · Undo" toast; a malformed one is left out, the open still goes.
    expect(ok({ mini: 1, type: "openView", view: "run", slot: "pane", undoName: "  Tidy Downloads " })).toMatchObject({ view: "run", undoName: "Tidy Downloads" });
    for (const bad of [3, "", "   ", "x".repeat(201), "a\nb", "a\u202eb"]) {
      const m = ok({ mini: 1, type: "openView", view: "run", undoName: bad });
      expect(m).toMatchObject({ view: "run" });
      expect(m).not.toHaveProperty("undoName");
    }
    expect(ok({ mini: 1, type: "openView", view: "m" })).not.toHaveProperty("undoName");
    // `arrive: "glow"`: the new pane arrives with the light. Any other word is left out, the open still goes.
    expect(ok({ mini: 1, type: "openView", app: "dev.mini.canvas", view: "main", slot: "pane", arrive: "glow" })).toMatchObject({ view: "main", arrive: "glow" });
    for (const bad of ["Glow", "slide", "", true, 1, null, ["glow"], undefined]) {
      const m = ok({ mini: 1, type: "openView", view: "m", arrive: bad });
      expect(m).toMatchObject({ view: "m" });
      expect(m).not.toHaveProperty("arrive");
    }
    for (const bad of ["acct_1/ws_b", { workspace: "" }, { workspace: 3 }, { org: "org_b" }, [], { workspace: "w", account: 7 }]) {
      expect(ok({ mini: 1, type: "openView", view: "m", context: bad })).toBeNull();
    }
  });
  it("openView beside: only true or false, and only with a place to open in", () => {
    const context = { account: "acct_1", org: "org_b", workspace: "acct_1/ws_b", project: "prj_1" };
    expect(ok({ mini: 1, type: "openView", view: "main", context, beside: true })).toMatchObject({ context, beside: true });
    expect(ok({ mini: 1, type: "openView", view: "main", context, beside: false })).not.toHaveProperty("beside");
    expect(ok({ mini: 1, type: "openView", view: "main", beside: true })).not.toHaveProperty("beside");
    for (const bad of ["true", 1, null, {}, [], "right"]) expect(ok({ mini: 1, type: "openView", view: "main", context, beside: bad })).toBeNull();
    expect(ok({ mini: 1, type: "openView", view: "main", context: { workspace: "" }, beside: true })).toBeNull();
  });
  it("openView ifOpen and closeView", () => {
    expect(ok({ mini: 1, type: "openView", app: "dev.mini.notes", view: "about", ifOpen: true })).toMatchObject({ view: "about", ifOpen: true });
    expect(ok({ mini: 1, type: "openView", view: "m", ifOpen: false })).not.toHaveProperty("ifOpen");
    expect(ok({ mini: 1, type: "openView", view: "m", ifOpen: "yes" })).toBeNull();
    expect(ok({ mini: 1, type: "closeView", view: "other", app: "dev.mini.agent" })).toEqual({ type: "closeView" });
  });
  it("toast", () => {
    expect(ok({ mini: 1, type: "toast", text: "Saved", action: "Undo" })).toEqual({ type: "toast", text: "Saved", action: "Undo" });
    expect(ok({ mini: 1, type: "toast", text: "Couldn't copy", tone: "error" })).toEqual({ type: "toast", text: "Couldn't copy", tone: "error" });
    // Words that nobody else has any more, for a button that copies them. An app's own button comes first.
    expect(ok({ mini: 1, type: "toast", text: "Not sent", tone: "error", copy: "My words" })).toEqual({ type: "toast", text: "Not sent", tone: "error", copy: "My words" });
    expect(ok({ mini: 1, type: "toast", text: "Not sent", copy: "  " })).toEqual({ type: "toast", text: "Not sent" });
    expect(ok({ mini: 1, type: "toast", text: "Not sent", action: "Open", copy: "My words" })).toEqual({ type: "toast", text: "Not sent", action: "Open" });
    expect(ok({ mini: 1, type: "toast", text: "Saved", tone: "loud" })).toEqual({ type: "toast", text: "Saved" });
    expect(ok({ mini: 1, type: "toast", text: "" })).toBeNull();
    expect(ok({ mini: 1, type: "toast", text: "x", action: 1 })).toBeNull();
    expect(ok({ mini: 1, type: "toast", text: "Saved", action: "Undo" })).not.toHaveProperty("secondAction");
  });
  it("toast with a second button (PO4)", () => {
    expect(ok({ mini: 1, type: "toast", text: "Draft saved", action: "Open", secondAction: "Share" }))
      .toEqual({ type: "toast", text: "Draft saved", action: "Open", secondAction: "Share" });
    // Only beside a first button, and never with the first one's label: left out, the toast still shows.
    expect(ok({ mini: 1, type: "toast", text: "Saved", secondAction: "Share" })).toEqual({ type: "toast", text: "Saved" });
    expect(ok({ mini: 1, type: "toast", text: "Saved", action: "Open", secondAction: " OPEN " })).not.toHaveProperty("secondAction");
    expect(ok({ mini: 1, type: "toast", text: "Saved", action: "Open", secondAction: "" })).not.toHaveProperty("secondAction");
    // Not text, or longer than a button label may be: the message is refused, as a bad `action` is.
    expect(ok({ mini: 1, type: "toast", text: "x", action: "Open", secondAction: 2 })).toBeNull();
    expect(ok({ mini: 1, type: "toast", text: "x", action: "Open", secondAction: "a".repeat(61) })).toBeNull();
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
  it("recognizes only an explicit full-width page declaration", () => {
    const msg = { mini: 1, type: "webview.bounds", pageId: "cef_test", bounds: { x: 3, y: 48, w: 800, h: 600 } };
    expect(ok({ ...msg, fillWidth: true })).toMatchObject({ fillWidth: true });
    for (const fillWidth of [undefined, false, "true", 1]) expect(ok({ ...msg, fillWidth })).not.toHaveProperty("fillWidth");
  });
  it("preserves the hidden page id and accepts legacy unscoped clears", () => {
    const clear = { mini: 1, type: "webview.bounds.clear" };
    expect(ok(clear)).toEqual({ type: clear.type });
    expect(ok({ ...clear, pageId: "cef_hidden" })).toEqual({ type: clear.type, pageId: "cef_hidden" });
    for (const pageId of ["", 4, "x".repeat(129)]) expect(ok({ ...clear, pageId })).toBeNull();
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

  it("validates island.hold: a gesture phase and nothing else", () => {
    for (const phase of ["start", "held", "end"]) expect(ok({ mini: 1, type: "island.hold", phase })).toEqual({ type: "island.hold", phase });
    expect(ok({ mini: 1, type: "island.hold" })).toBeNull();
    expect(ok({ mini: 1, type: "island.hold", phase: "open" })).toBeNull();
    // Whatever else is sent along (a position, a key, an entry) is dropped.
    expect(ok({ mini: 1, type: "island.hold", phase: "held", x: 4, key: "a/b", action: "approve" })).toEqual({ type: "island.hold", phase: "held" });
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
    expect(ok({ mini: 1, type: "dashwrite.clear", extra: "ignored" })).toEqual({ type: "dashwrite.clear" });
    expect(ok({ mini: 1, type: "suggestions", cards: [] })).toBeNull(); // shell → app only
    // the Dashboard catalog's "Add to sidebar" and "Get app"
    expect(ok({ mini: 1, type: "widget.place", target: "sidebar", app: "dev.mini.notes", widget: "recent", size: "s" })).toEqual({ type: "widget.place", target: "sidebar", app: "dev.mini.notes", widget: "recent", size: "s" });
    expect(ok({ mini: 1, type: "widget.place", target: "topbar", app: "a", widget: "w", size: "s" })).toBeNull();
    expect(ok({ mini: 1, type: "widget.place", target: "sidebar", app: "a", widget: "w", size: "huge" })).toBeNull();
    expect(ok({ mini: 1, type: "widget.place", target: "gallery", app: "", widget: "w", size: "m" })).toBeNull();
    expect(ok({ mini: 1, type: "widgets.library", widgets: [] })).toBeNull(); // shell → app only
  });
});

describe("an app's own thread: request.review and question.answer", () => {
  it("request.review carries a well-formed request id and nothing else", () => {
    expect(ok({ mini: 1, type: "request.review", requestId: "req_1", decision: "allow_always" })).toEqual({ type: "request.review", requestId: "req_1" });
    expect(ok({ mini: 1, type: "request.review" })).toBeNull();
    expect(ok({ mini: 1, type: "request.review", requestId: "" })).toBeNull();
    expect(ok({ mini: 1, type: "request.review", requestId: 7 })).toBeNull();
    expect(ok({ mini: 1, type: "request.review", requestId: "../settings" })).toBeNull();
    expect(ok({ mini: 1, type: "request.review", requestId: "r".repeat(201) })).toBeNull();
  });
  it("question.answer is answer or deny only, with bounded choice and text", () => {
    expect(ok({ mini: 1, type: "question.answer", id: "q1", requestId: "req_1", decision: "answer", choiceId: "a" })).toEqual({ type: "question.answer", id: "q1", requestId: "req_1", decision: "answer", choiceId: "a" });
    expect(ok({ mini: 1, type: "question.answer", requestId: "req_1", decision: "answer", text: "Tuesday" })).toEqual({ type: "question.answer", id: undefined, requestId: "req_1", decision: "answer", text: "Tuesday" });
    expect(ok({ mini: 1, type: "question.answer", requestId: "req_1", decision: "answer", done: true })).toMatchObject({ decision: "answer", done: true });
    // A cancel carries nothing else.
    expect(ok({ mini: 1, type: "question.answer", requestId: "req_1", decision: "deny", choiceId: "a", text: "x" })).toEqual({ type: "question.answer", id: undefined, requestId: "req_1", decision: "deny" });
    // Never a permission decision.
    for (const decision of ["allow_once", "allow_task", "allow_always", "allow_task_site", "", undefined, 1]) expect(ok({ mini: 1, type: "question.answer", requestId: "req_1", decision, choiceId: "a" })).toBeNull();
    expect(ok({ mini: 1, type: "question.answer", requestId: "req_1", decision: "answer" })).toBeNull(); // nothing to send
    expect(ok({ mini: 1, type: "question.answer", requestId: "req_1", decision: "answer", text: "   " })).toBeNull();
    expect(ok({ mini: 1, type: "question.answer", requestId: "req_1", decision: "answer", text: "x".repeat(ANSWER_LIMITS.text) })).toMatchObject({ decision: "answer" });
    expect(ok({ mini: 1, type: "question.answer", requestId: "req_1", decision: "answer", text: "x".repeat(ANSWER_LIMITS.text + 1) })).toBeNull();
    expect(ok({ mini: 1, type: "question.answer", requestId: "req_1", decision: "answer", choiceId: "c".repeat(ANSWER_LIMITS.choiceId + 1) })).toBeNull();
    expect(ok({ mini: 1, type: "question.answer", requestId: "req_1", decision: "answer", choiceId: 3 })).toBeNull();
    expect(ok({ mini: 1, type: "question.answer", requestId: "req_1", decision: "answer", choiceId: "a", done: "yes" })).toBeNull();
    expect(ok({ mini: 1, type: "question.answer", decision: "answer", choiceId: "a" })).toBeNull();
    expect(ok({ mini: 1, type: "question.answer", requestId: "req 1", decision: "answer", choiceId: "a" })).toBeNull();
    expect(ok({ mini: 1, type: "question.answer.result", re: "q1", ok: true })).toBeNull(); // shell → app only
  });

  const question = (o: Partial<ApprovalRequest> = {}, detail: Record<string, unknown> = {}): ApprovalRequest => ({
    id: "req_q", kind: "question", actor: { kind: "agent", runId: "run_1", appId: "dev.mini.agent" }, summary: "Which day?", risk: "low", status: "pending",
    limits: {}, createdAt: 1, expiresAt: 2, routedTo: "user", detail: { prompt: "Which day?", choices: [{ id: "tue", label: "Tuesday" }, { id: "wed", label: "Wednesday" }], allowText: true, ...detail }, ...o,
  });
  const msg = (o: Record<string, unknown> = {}) => ({ requestId: "req_q", decision: "answer" as const, ...o });

  it("Canvas may answer for the Agent, whose board it holds, and for nobody else; and nobody else may", () => {
    const board = { forAgent: true };
    expect(questionDecision(question(), msg({ choiceId: "tue" }), "dev.mini.canvas", board)).toEqual({ ok: true, decision: "answer", answer: { choiceId: "tue" } });
    expect(questionDecision(question(), msg({ choiceId: "tue" }), "dev.mini.canvas")).toMatchObject({ ok: false, reason: expect.stringContaining("another app") });
    expect(questionDecision(question({ actor: { kind: "agent", runId: "run_2", appId: "dev.mini.browser" } }), msg({ choiceId: "tue" }), "dev.mini.canvas", board).ok).toBe(false);
    expect(questionDecision(question(), msg({ choiceId: "tue" }), "dev.mini.notes", board).ok).toBe(false);
    expect(questionDecision(question(), msg({ choiceId: "never" }), "dev.mini.canvas", board).ok).toBe(false);
    for (const kind of ["action", "capability", "credential", "install", "update", "agent_connect"] as const) for (const decision of ["answer", "deny"] as const)
      expect(questionDecision(question({ kind }), msg({ choiceId: "tue", decision }), "dev.mini.canvas", board).ok).toBe(false);
    expect(requestFrom(question(), "dev.mini.canvas", board)).toBe(true);
    expect(requestFrom(question(), "dev.mini.canvas")).toBe(false);
  });
  it("questionDecision answers only a pending question the same app asked", () => {
    expect(questionDecision(question(), msg({ choiceId: "tue" }), "dev.mini.agent")).toEqual({ ok: true, decision: "answer", answer: { choiceId: "tue" } });
    expect(questionDecision(question(), msg({ choiceId: "wed", text: "  after lunch " }), "dev.mini.agent")).toEqual({ ok: true, decision: "answer", answer: { choiceId: "wed", text: "after lunch" } });
    expect(questionDecision(question(), msg({ decision: "deny" }), "dev.mini.agent")).toEqual({ ok: true, decision: "deny" });
    expect(questionDecision(question({ actor: { kind: "app", appId: "dev.mini.agent" } }), msg({ text: "Friday" }), "dev.mini.agent")).toMatchObject({ ok: true, answer: { text: "Friday" } });
    // Another app's question, a request that is not a question, an answered one, an admin's one, a missing one.
    expect(questionDecision(question(), msg({ choiceId: "tue" }), "dev.mini.notes")).toMatchObject({ ok: false, reason: expect.stringContaining("another app") });
    expect(questionDecision(question({ actor: { kind: "external", agentId: "x", name: "Codex" } }), msg({ choiceId: "tue" }), "dev.mini.agent").ok).toBe(false);
    expect(questionDecision(question({ actor: { kind: "user" } }), msg({ choiceId: "tue" }), "dev.mini.agent").ok).toBe(false);
    for (const kind of ["action", "capability", "credential", "install", "update", "agent_connect"] as const) {
      expect(questionDecision(question({ kind }), msg({ choiceId: "tue" }), "dev.mini.agent")).toMatchObject({ ok: false, reason: expect.stringContaining("Only a question") });
      expect(questionDecision(question({ kind }), msg({ decision: "deny" }), "dev.mini.agent").ok).toBe(false); // not even a deny
    }
    expect(questionDecision(question({ status: "allowed" }), msg({ choiceId: "tue" }), "dev.mini.agent").ok).toBe(false);
    expect(questionDecision(question({ routedTo: "org:acme" }), msg({ choiceId: "tue" }), "dev.mini.agent")).toMatchObject({ ok: false, reason: expect.stringContaining("admin") });
    expect(questionDecision(undefined, msg({ choiceId: "tue" }), "dev.mini.agent").ok).toBe(false);
    expect(questionDecision(question({ id: "req_other" }), msg({ choiceId: "tue" }), "dev.mini.agent").ok).toBe(false);
  });

  it("questionDecision keeps the answer to what the question takes", () => {
    expect(questionDecision(question(), msg({ choiceId: "thu" }), "dev.mini.agent")).toMatchObject({ ok: false, reason: "That is not one of the choices." });
    expect(questionDecision(question({}, { allowText: false }), msg({ text: "Friday" }), "dev.mini.agent")).toMatchObject({ ok: false, reason: expect.stringContaining("typed answer") });
    expect(questionDecision(question(), msg({ done: true }), "dev.mini.agent")).toMatchObject({ ok: false, reason: expect.stringContaining("not waiting") });
    expect(questionDecision(question({}, { choices: [], allowText: false, waitFor: { kind: "sign-in" } }), msg({ done: true }), "dev.mini.agent")).toEqual({ ok: true, decision: "answer", answer: { done: true } });
    expect(questionDecision(question(), msg({}), "dev.mini.agent").ok).toBe(false);
    expect(requestFromApp({ actor: { kind: "agent", runId: "r", appId: "a" } }, "a")).toBe(true);
    expect(requestFromApp({ actor: { kind: "system" } }, "a")).toBe(false);
  });
});

describe("engine actions and Browser tab drags", () => {
  it("requires a request id and a valid action", () => {
    expect(ok({ mini: 1, type: "ui/engineAction", id: "r1", action: "warm", engineId: "pack" })).toEqual({ type: "ui/engineAction", id: "r1", action: "warm", engineId: "pack" });
    expect(ok({ mini: 1, type: "ui/engineAction", action: "warm", engineId: "pack" })).toBeNull();
    expect(ok({ mini: 1, type: "ui/engineAction", id: "r1", action: "execute", engineId: "pack" })).toBeNull();
  });
  it("validates a drag payload and finite end coordinates", () => {
    const tab = { appId: "dev.mini.browser", tabId: "t", url: "", title: "Tab", sourceInstance: "a" };
    expect(ok({ mini: 1, type: "ui/tabDrag", active: true, tab })).toEqual({ type: "ui/tabDrag", active: true, tab });
    expect(ok({ mini: 1, type: "ui/tabDrag", active: true })).toBeNull();
    expect(ok({ mini: 1, type: "ui/tabDrag", active: false, end: { x: Infinity, y: 0 } })).toEqual({ type: "ui/tabDrag", active: false });
    expect(ok({ mini: 1, type: "ui/tabDrag", active: false, end: { x: -5, y: 0, unhandled: true } })).toMatchObject({ end: { x: -5, y: 0, unhandled: true } });
  });
});

it("preserves validated pane/window routing", () => {
  const base = { mini: 1, type: "openView", view: "main" };
  expect(ok({ ...base, slot: "window", instance: "pane-2", newInstance: true })).toMatchObject({ slot: "window", instance: "pane-2", newInstance: true });
  expect(ok({ ...base, slot: "pane", popout: true })).toMatchObject({ slot: "window" });
  for (const instance of ["", "  ", "x".repeat(129), "x\ny", "x\u007fy", 3]) expect(ok({ ...base, instance })).toBeNull();
  expect(ok({ ...base, newInstance: "true" })).toBeNull();
  expect(ok({ ...base, popout: 1 })).toBeNull();
});

describe("kin.open (a press on a Kin line in the Browser's Highlights rail)", () => {
  const m = (rest: Record<string, unknown>) => ok({ mini: 1, type: "kin.open", ...rest });
  it("takes a tab id and a token, each 1 to 200 characters with no control characters, and nothing else", () => {
    expect(m({ tabId: "t1", ref: "k3" })).toEqual({ type: "kin.open", tabId: "t1", ref: "k3" });
    expect(m({ tabId: "t1", ref: "k3", key: "dev.mini.agent\u001fc1", url: "https://x.example" })).toEqual({ type: "kin.open", tabId: "t1", ref: "k3" });
    expect(m({ tabId: "t".repeat(200), ref: "k".repeat(200) })).toEqual({ type: "kin.open", tabId: "t".repeat(200), ref: "k".repeat(200) });
  });
  it("refuses a missing, empty, long, non-string or control-character value", () => {
    expect(m({ tabId: "t1" })).toBeNull();
    expect(m({ ref: "k3" })).toBeNull();
    expect(m({ tabId: "", ref: "k3" })).toBeNull();
    expect(m({ tabId: "t1", ref: "" })).toBeNull();
    expect(m({ tabId: "t".repeat(201), ref: "k3" })).toBeNull();
    expect(m({ tabId: "t1", ref: "k".repeat(201) })).toBeNull();
    expect(m({ tabId: 1, ref: "k3" })).toBeNull();
    expect(m({ tabId: "t1", ref: ["k3"] })).toBeNull();
    expect(m({ tabId: "t\n1", ref: "k3" })).toBeNull();
    expect(m({ tabId: "t1", ref: "k\u007f3" })).toBeNull();
  });
});

describe("stain.show (a press on a Stain mark in a Notes or Editor Preview)", () => {
  const m = (rest: Record<string, unknown>) => ok({ mini: 1, type: "stain.show", ...rest });
  it("takes a value and a site, and nothing else", () => {
    expect(m({ value: "tips@news.example", origin: "news.example" })).toEqual({ type: "stain.show", value: "tips@news.example", origin: "news.example" });
    expect(m({ value: "€22", origin: "shop.example", label: "x", id: "e1" })).toEqual({ type: "stain.show", value: "€22", origin: "shop.example" });
    expect(m({ value: "v".repeat(200), origin: "a.example" })).toEqual({ type: "stain.show", value: "v".repeat(200), origin: "a.example" });
  });
  it("refuses a missing, empty, long or control-character value, and a site that is not a lower-case host", () => {
    expect(m({ origin: "a.example" })).toBeNull();
    expect(m({ value: "x@a.example" })).toBeNull();
    expect(m({ value: "", origin: "a.example" })).toBeNull();
    expect(m({ value: "v".repeat(201), origin: "a.example" })).toBeNull();
    expect(m({ value: "a\nb", origin: "a.example" })).toBeNull();
    expect(m({ value: 22, origin: "a.example" })).toBeNull();
    expect(m({ value: "x", origin: "A.example" })).toBeNull();
    expect(m({ value: "x", origin: "https://a.example/" })).toBeNull();
    expect(m({ value: "x", origin: "" })).toBeNull();
  });
});

describe("stain.forgot (the Agent's memory sheet forgot a value it put into Mini)", () => {
  it("carries nothing: any value, site or other field is dropped", () => {
    expect(ok({ mini: 1, type: "stain.forgot" })).toEqual({ type: "stain.forgot" });
    expect(ok({ mini: 1, type: "stain.forgot", value: "tips@news.example", origin: "news.example", n: 3 })).toEqual({ type: "stain.forgot" });
  });
});

describe("what a built app could not save", () => {
  const m = (type: string, rest: Record<string, unknown> = {}) => ok({ mini: 1, type, ...rest });
  it("takes `unsaved` with a yes or no only", () => {
    expect(m("unsaved", { on: true })).toEqual({ type: "unsaved", on: true });
    expect(m("unsaved", { on: false })).toEqual({ type: "unsaved", on: false });
    expect(m("unsaved", { on: "yes" })).toBeNull();
    expect(m("unsaved", {})).toBeNull();
    expect(m("typing", { on: true, words: "x" })).toEqual({ type: "typing", on: true });
    expect(m("typing", { on: 1 })).toBeNull();
  });
  it("hears an app made before 1.8.0, whose message is no envelope, and keeps none of its words", () => {
    const win = {}, old = (data: unknown, source: unknown = win, origin = "null") => parseAppMessage({ data, source, origin }, win, "http://127.0.0.1:7410");
    expect(old({ type: "app-storage-error", message: "Could not save: <b>x</b>" })).toEqual({ type: "old.unsaved", reading: false });
    expect(old({ type: "app-storage-error", message: "Could not load saved data: offline" })).toEqual({ type: "old.unsaved", reading: true });
    expect(old({ type: "app-storage-error" })).toBeNull();
    expect(old({ type: "app-error", message: "x" })).toBeNull();
    expect(old({ type: "app-storage-error", message: "Could not save" }, {})).toBeNull();
    expect(old({ type: "app-storage-error", message: "Could not save" }, win, "https://example.net")).toBeNull();
  });
});

describe("app.error", () => {
  const m = (type: string, rest: Record<string, unknown> = {}) => ok({ mini: 1, type, ...rest });
  it("takes a kind, a blank flag and a short plain message", () => {
    expect(m("app.error", { kind: "error", blank: false, message: "x is undefined" })).toEqual({ type: "app.error", kind: "error", blank: false, message: "x is undefined" });
    expect(m("app.error", { kind: "rejection", blank: true, message: "  a\n\n b " })).toEqual({ type: "app.error", kind: "rejection", blank: true, message: "a b" });
  });
  it("cuts a long message and accepts a missing one, but refuses an unknown kind or a non-boolean blank", () => {
    expect((m("app.error", { kind: "error", blank: false, message: "y".repeat(500) }) as { message: string }).message).toHaveLength(160);
    expect(m("app.error", { kind: "error", blank: false })).toEqual({ type: "app.error", kind: "error", blank: false, message: "" });
    expect(m("app.error", { kind: "crash", blank: false, message: "" })).toBeNull();
    expect(m("app.error", { kind: "error", blank: "yes", message: "" })).toBeNull();
  });
});

describe("collab and announce messages", () => {
  const m = (type: string, rest: Record<string, unknown> = {}) => ok({ mini: 1, type, ...rest });

  it("collab.scope.get needs an id to answer", () => {
    expect(m("collab.scope.get", { id: "r1" })).toEqual({ type: "collab.scope.get", id: "r1" });
    expect(m("collab.scope.get")).toBeNull();
    expect(m("collab.scope.get", { id: 7 })).toBeNull();
  });

  it("collab.local carries room, scopeKey and an object payload under the cap", () => {
    const payload = { k: "ops", head: 3, session: "s1", ops: [{ op: "set", id: "a", value: 1 }] };
    expect(m("collab.local", { room: "main", scopeKey: "p:home", payload })).toEqual({ type: "collab.local", room: "main", scopeKey: "p:home", payload });
    expect(m("collab.local", { scopeKey: "p:home", payload })).toBeNull();
    expect(m("collab.local", { room: "main", payload })).toBeNull();
    expect(m("collab.local", { room: "r".repeat(65), scopeKey: "p:home", payload })).toBeNull();
    expect(m("collab.local", { room: "main", scopeKey: "p:home" })).toBeNull();
    expect(m("collab.local", { room: "main", scopeKey: "p:home", payload: "x" })).toBeNull();
    expect(m("collab.local", { room: "main", scopeKey: "p:home", payload: [1] })).toBeNull();
    expect(m("collab.local", { room: "main", scopeKey: "p:home", payload: { k: "ops", blob: "x".repeat(COLLAB_LOCAL_MAX) } })).toBeNull();
  });

  it("collab.status is the room's report, with clean peers", () => {
    const peers = [{ id: "u2", name: "Ben", role: "member", hue: 3, editing: "card-1", extra: 1 }, { id: "u3", name: "", role: "viewer", hue: 0 }];
    expect(m("collab.status", { room: "main", status: "live", readOnly: false, peers })).toEqual({
      type: "collab.status", room: "main", status: "live", readOnly: false,
      peers: [{ id: "u2", name: "Ben", role: "member", hue: 3, editing: "card-1" }, { id: "u3", name: "", role: "viewer", hue: 0 }],
    });
    const base = { room: "main", status: "offline", readOnly: true, peers: [] };
    expect(m("collab.status", base)).toMatchObject({ status: "offline", readOnly: true, peers: [] });
    expect(m("collab.status", { ...base, waiting: 3 })).toMatchObject({ waiting: 3 });
    expect(m("collab.status", { ...base, waiting: 0 })).not.toHaveProperty("waiting");
    for (const waiting of [-1, 1.5, "3", null]) expect(m("collab.status", { ...base, waiting })).toBeNull();
    expect(m("collab.status", { ...base, room: undefined })).toBeNull();
    expect(m("collab.status", { ...base, status: "busy" })).toBeNull();
    expect(m("collab.status", { ...base, readOnly: "yes" })).toBeNull();
    expect(m("collab.status", { ...base, peers: undefined })).toBeNull();
    expect(m("collab.status", { ...base, peers: [{ id: "u", name: "N", role: "wizard", hue: 1 }] })).toBeNull();
    expect(m("collab.status", { ...base, peers: [{ id: "u", name: "N", role: "member" }] })).toBeNull();
    expect(m("collab.status", { ...base, peers: [{ name: "N", role: "member", hue: 1 }] })).toBeNull();
    expect(m("collab.status", { ...base, peers: [{ id: "u", name: "N", role: "member", hue: 1, editing: 4 }] })).toBeNull();
    expect(m("collab.status", { ...base, peers: ["u"] })).toBeNull();
    expect(m("collab.status", { ...base, peers: Array.from({ length: 65 }, (_, i) => ({ id: `u${i}`, name: "N", role: "member", hue: 1 })) })).toBeNull();
  });

  it("collab.mode is personal or team", () => {
    expect(m("collab.mode", { mode: "personal" })).toEqual({ type: "collab.mode", mode: "personal" });
    expect(m("collab.mode", { mode: "team" })).toEqual({ type: "collab.mode", mode: "team" });
    expect(m("collab.mode", { mode: "solo" })).toBeNull();
    expect(m("collab.mode")).toBeNull();
  });
  it("collab.keeps counts whole changes under a name", () => {
    expect(m("collab.keeps", { room: "tasks", waiting: 2 })).toEqual({ type: "collab.keeps", room: "tasks", waiting: 2 });
    expect(m("collab.keeps", { room: "tasks", waiting: 0 })).toEqual({ type: "collab.keeps", room: "tasks", waiting: 0 });
    for (const bad of [{ waiting: 1 }, { room: "", waiting: 1 }, { room: "tasks" }, { room: "tasks", waiting: -1 }, { room: "tasks", waiting: 1.5 }, { room: "x".repeat(65), waiting: 1 }]) expect(m("collab.keeps", bad)).toBeNull();
  });

  it("collab.who keeps one plain line for the name and asks only on `true`", () => {
    expect(m("collab.who")).toEqual({ type: "collab.who" });
    expect(m("collab.who", { item: " Price\n\u202elist ", ask: true })).toEqual({ type: "collab.who", item: "Price list", ask: true });
    expect(m("collab.who", { item: "\u200b", ask: "yes" })).toEqual({ type: "collab.who" });
    expect(m("collab.who", { item: "x".repeat(400) })).toEqual({ type: "collab.who", item: "x".repeat(120) });
    expect(m("collab.who", { item: 7 })).toEqual({ type: "collab.who" });
  });

  it("collab.away takes real days, one plain line of words and a cover with a name", () => {
    const days = { from: "2026-12-28", to: "2027-01-02" };
    expect(m("collab.away", { ...days, words: " On\nholiday ", cover: { id: "u_ben", name: "Ben", note: "no" }, more: 1 })).toEqual({ type: "collab.away", ...days, words: "On holiday", cover: { id: "u_ben", name: "Ben" } });
    expect(m("collab.away", { ...days, words: 7, cover: { id: "u ben", name: "" } })).toEqual({ type: "collab.away", ...days });
    for (const bad of [{}, { from: days.from }, { from: days.to, to: days.from }, { from: "2026-02-31", to: days.to }, { from: 1, to: 2 }]) expect(m("collab.away", bad)).toBeNull();
  });

  it("announce takes up to 200 characters and a known priority", () => {
    expect(m("announce", { text: "Saved." })).toEqual({ type: "announce", text: "Saved.", priority: "polite" });
    expect(m("announce", { text: " Lost connection. ", priority: "assertive" })).toEqual({ type: "announce", text: "Lost connection.", priority: "assertive" });
    expect(m("announce", { text: "x".repeat(ANNOUNCE_MAX) })).not.toBeNull();
    expect(m("announce", { text: "x".repeat(ANNOUNCE_MAX + 1) })).toBeNull();
    expect(m("announce", { text: "   " })).toBeNull();
    expect(m("announce", { text: 5 })).toBeNull();
    expect(m("announce")).toBeNull();
    expect(m("announce", { text: "Hi", priority: "loud" })).toBeNull();
  });
});

describe("selection", () => {
  const sel = (over: Record<string, unknown>) => ok({ mini: 1, type: "selection", text: "hi", ...over });
  it("needs a string text and cuts it to 4000 characters", () => {
    expect(sel({ text: 5 })).toBeNull();
    expect(ok({ mini: 1, type: "selection" })).toBeNull();
    expect(sel({})).toEqual({ type: "selection", text: "hi" });
    expect((sel({ text: "a".repeat(5000) }) as { text: string }).text.length).toBe(4000);
    expect(sel({ text: "" })).toEqual({ type: "selection", text: "" });
  });
  it("keeps a rect only when all four are finite and the size is not negative", () => {
    expect(sel({ rect: { x: 1, y: 2, w: 3, h: 4 } })).toEqual({ type: "selection", text: "hi", rect: { x: 1, y: 2, w: 3, h: 4 } });
    expect(sel({ rect: { x: 1, y: 2, w: 0, h: 0 } })).toMatchObject({ rect: { x: 1, y: 2, w: 0, h: 0 } });
    expect(sel({ rect: { x: 1, y: 2, w: -3, h: 4 } })).toEqual({ type: "selection", text: "hi" });
    expect(sel({ rect: { x: 1, y: 2, w: 3 } })).toEqual({ type: "selection", text: "hi" });
    expect(sel({ rect: { x: "1", y: 2, w: 3, h: 4 } })).toEqual({ type: "selection", text: "hi" });
    expect(sel({ rect: { x: Infinity, y: 2, w: 3, h: 4 } })).toEqual({ type: "selection", text: "hi" });
  });
  it("keeps url only when it is a short http(s) address, and cuts title to 300", () => {
    expect(sel({ url: "https://a.example/p?q=1" })).toMatchObject({ url: "https://a.example/p?q=1" });
    expect(sel({ url: "javascript:alert(1)" })).toEqual({ type: "selection", text: "hi" });
    expect(sel({ url: "file:///etc/passwd" })).toEqual({ type: "selection", text: "hi" });
    expect(sel({ url: "not a url" })).toEqual({ type: "selection", text: "hi" });
    expect(sel({ url: `https://a.example/${"x".repeat(2048)}` })).toEqual({ type: "selection", text: "hi" });
    expect((sel({ title: "t".repeat(400) }) as { title: string }).title.length).toBe(300);
  });
  it("keeps editable only when boolean", () => {
    expect(sel({ editable: true })).toMatchObject({ editable: true });
    expect(sel({ editable: "yes" })).toEqual({ type: "selection", text: "hi" });
  });
  it("keeps the note words can go into as one short line, with words that are not private", () => {
    expect(sel({ addTo: { name: "Harbour\u202e notes", shared: true, id: "n_1" } })).toEqual({ type: "selection", text: "hi", addTo: { name: "Harbour notes", shared: true } });
    expect(sel({ addTo: { name: "x".repeat(500), shared: "yes" } })).toEqual({ type: "selection", text: "hi", addTo: { name: "x".repeat(80) } });
    for (const bad of ["Harbour", { name: "" }, { name: 3 }, null]) expect(sel({ addTo: bad })).toEqual({ type: "selection", text: "hi" });
    expect(sel({ addTo: { name: "Harbour" }, private: true })).toEqual({ type: "selection", text: "", private: true });
  });
  it("keeps whereFrom only as true, with words that are not private", () => {
    expect(sel({ whereFrom: true })).toEqual({ type: "selection", text: "hi", whereFrom: true });
    expect(sel({ whereFrom: "yes" })).toEqual({ type: "selection", text: "hi" });
    expect(sel({ whereFrom: true, text: "" })).toEqual({ type: "selection", text: "" });
    expect(sel({ whereFrom: true, private: true })).toEqual({ type: "selection", text: "", private: true });
  });
  it("forces the text empty when private", () => {
    expect(sel({ text: "secret", private: true, url: "https://a.example" })).toEqual({ type: "selection", text: "", url: "https://a.example", private: true });
  });
});

// Your events from other workspaces (labs; state/otherSchedulesMsg.ts). Who may send them is the frame's (frame/otherScheduleFrames.ui.test.ts).
describe("schedule.others", () => {
  const place = "p0123456789abcdef";
  it("reads the days shown, at most 42 of them, and nothing sent along", () => {
    expect(ok({ mini: 1, type: "schedule.others", from: "2026-12-21", to: "2026-12-27", workspace: "ws" })).toEqual({ type: "schedule.others", from: "2026-12-21", to: "2026-12-27" });
    expect(ok({ mini: 1, type: "schedule.others", from: "2026-01-01", to: "2026-02-11" })).not.toBeNull();
    for (const bad of [{}, { from: "2026-12-21" }, { from: "2026-12-27", to: "2026-12-21" }, { from: "2026-01-01", to: "2026-02-12" }, { from: "2026-02-30", to: "2026-03-01" }, { from: "2026-1-1", to: "2026-01-02" }, { from: 1, to: 2 }]) {
      expect(ok({ mini: 1, type: "schedule.others", ...bad })).toBeNull();
    }
  });
  it("opens only by a place's key, an event's id and a day", () => {
    expect(ok({ mini: 1, type: "schedule.others.open", place, id: "e1", day: "2026-12-24", app: "dev.mini.notes" })).toEqual({ type: "schedule.others.open", place, id: "e1", day: "2026-12-24" });
    for (const bad of [{ place: "local:me" }, { place: `${place}0` }, { id: "" }, { id: "a\nb" }, { id: "x".repeat(257) }, { day: "today" }, { day: undefined }]) {
      expect(ok({ mini: 1, type: "schedule.others.open", place, id: "e1", day: "2026-12-24", ...bad })).toBeNull();
    }
  });
  it("asks for \"Who can do what\" only with an app's team key", () => {
    expect(ok({ mini: 1, type: "shared.roles", key: "k3y0fth1s", app: "dev.mini.notes" })).toEqual({ type: "shared.roles", key: "k3y0fth1s" });
    for (const key of [undefined, "", "a", "Key", "a.sharing", "../x", "x".repeat(17)]) expect(ok({ mini: 1, type: "shared.roles", key })).toBeNull();
  });
});
