import { describe, expect, it } from "vitest";
import type { IntentHandler } from "@mini/types";
import { fitting, pickIndex, rememberedFor, summarize, withDefault } from "./intents";
import { parseAppMessage } from "./bridgeMsg";

const h = (id: string, extra: Partial<IntentHandler> = {}): IntentHandler => ({ id, intent: "open.url", appId: id.split("/")[0]!, appName: id, title: id, kind: "view", icon: "", ...extra });

describe("intent chooser logic", () => {
  it("filters handlers by URL scheme", () => {
    const list = [h("browser/view:main"), h("editor/view:main", { schemes: ["file"] })];
    expect(fitting(list, { url: "https://a.example" }).map((x) => x.id)).toEqual(["browser/view:main"]);
    expect(fitting(list, { url: "file:///tmp/a.rs" }).map((x) => x.id)).toEqual(["browser/view:main", "editor/view:main"]);
    expect(fitting(list, { text: "no url" }).map((x) => x.id)).toEqual(["browser/view:main"]);
  });
  it("remembers one handler per intent", () => {
    const list = [h("a/x"), h("b/y")];
    const d = withDefault({ "share.url": "a/x", junk: 3 }, "open.url", "b/y");
    expect(d).toEqual({ "share.url": "a/x", "open.url": "b/y" });
    expect(rememberedFor(d, "open.url", list)?.id).toBe("b/y");
    expect(rememberedFor(d, "share.url", [h("b/y")])).toBeUndefined(); // uninstalled since
    expect(withDefault(d, "open.url", null)).toEqual({ "share.url": "a/x" });
    expect(rememberedFor(null, "open.url", list)).toBeUndefined();
  });
  it("summarizes what is sent", () => {
    expect(summarize("share.url", { url: "https://example.com/a", title: "A page" })).toBe("A page · example.com");
    expect(summarize("share.url", { url: "https://example.com/a", title: "example.com" })).toBe("example.com");
    expect(summarize("open.url", { url: "file:///tmp/my%20file.rs" })).toBe("/tmp/my file.rs");
    expect(summarize("ask.agent", { prompt: "Why\n does   it fail?" })).toBe("Why does it fail?");
    expect(summarize("create.note", { text: "x".repeat(200) }).length).toBe(90);
  });
  it("reads ⌘1–9", () => {
    expect(pickIndex({ key: "1", metaKey: true })).toBe(0);
    expect(pickIndex({ key: "9", ctrlKey: true })).toBe(8);
    expect(pickIndex({ key: "1" })).toBeNull();
    expect(pickIndex({ key: "0", metaKey: true })).toBeNull();
    expect(pickIndex({ key: "2", metaKey: true, altKey: true })).toBeNull();
  });
  it("validates intent.send from frames", () => {
    const win = {};
    const parse = (data: unknown) => parseAppMessage({ data, source: win, origin: "null" }, win);
    expect(parse({ mini: 1, type: "intent.send", id: "a1", intent: "share.url", data: { url: "https://a" } })).toEqual({ type: "intent.send", id: "a1", intent: "share.url", data: { url: "https://a" }, choose: false });
    expect(parse({ mini: 1, type: "intent.send", intent: "share.url", data: {} })).toBeNull(); // needs an id
    expect(parse({ mini: 1, type: "intent.send", id: "a1", intent: "Share URL", data: {} })).toBeNull();
    expect(parse({ mini: 1, type: "intent.send", id: "a1", intent: "share.url", data: "x" })).toBeNull();
    expect(parse({ mini: 1, type: "intent.send", id: "a1", intent: "share.text", data: { text: "x".repeat(3 * 1024 * 1024 + 1) } })).toBeNull();
  });
});
