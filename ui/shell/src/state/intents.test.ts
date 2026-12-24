import { describe, expect, it } from "vitest";
import type { IntentHandler } from "@mini/types";
import { choiceNoun, defaultKey, eventWhen, fitting, handlerApp, intentVerb, lastFirst, linkAddress, linkChoices, linkKind, needsFacts, opensDirectly, pairedNow, pickIndex, pinnedView, rememberedChoice, rememberedFor, sendPreview, summarize, typeAhead, usable, withDefault } from "./intents";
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
  it("carries a choice over when the chosen app moved its handler to one view, and never onto an action or a guess", () => {
    const sheet = h("dev.mini.notes/view:capture", { intent: "share.url" });
    const agent = h("dev.mini.agent/view:panel", { intent: "share.url" });
    const old = { "share.url": "dev.mini.notes/notes.create.v1" };
    expect(rememberedFor(old, "share.url", [agent, sheet])?.id).toBe("dev.mini.notes/view:capture");
    expect(rememberedChoice(old, "share.url", { url: "https://a.example/" }, [agent, sheet])?.id).toBe("dev.mini.notes/view:capture");
    // A silent action is never chosen for the person on the strength of an older choice.
    expect(rememberedFor({ "share.url": "dev.mini.notes/view:capture" }, "share.url", [agent, h("dev.mini.notes/notes.create.v1", { kind: "action" })])).toBeUndefined();
    // Two handlers of that app: which one is a guess, so Mini asks.
    expect(rememberedFor(old, "share.url", [agent, sheet, h("dev.mini.notes/view:main", { intent: "share.url" })])).toBeUndefined();
    // The app is gone: nothing else is chosen.
    expect(rememberedFor(old, "share.url", [agent])).toBeUndefined();
  });
  it("a handler the sender named is used at once only when it opens a view", () => {
    expect(pinnedView([h("dev.mini.notes/view:capture", { intent: "share.text" })])).toBe(true);
    expect(pinnedView([h("dev.mini.notes/notes.create.v1", { intent: "create.note", kind: "action" })])).toBe(false);
    expect(pinnedView([])).toBe(false);
    expect(pinnedView([h("a/view:x"), h("b/view:y")])).toBe(false);
  });
  it("summarizes what is sent", () => {
    expect(summarize("share.url", { url: "https://example.com/a", title: "A page" })).toBe("A page · example.com");
    expect(summarize("share.url", { url: "https://example.com/a", title: "example.com" })).toBe("example.com");
    expect(summarize("share.url", { url: "https://example.com/a", title: "T".repeat(200) })).toMatch(/^T+… · example\.com$/); // the site stays
    expect(summarize("open.url", { url: "file:///tmp/my%20file.rs" })).toBe("/tmp/my file.rs");
    expect(summarize("ask.agent", { prompt: "Why\n does   it fail?" })).toBe("Why does it fail?");
    expect(summarize("create.note", { text: "x".repeat(200) }).length).toBe(90);
  });
  it("gives the whole address of a web link being opened, and of nothing else", () => {
    expect(linkAddress("open.url", { url: "https://Example.com/a?note=my%20secret" })).toBe("https://example.com/a?note=my%20secret");
    expect(linkAddress("open.url", { url: "file:///tmp/a.rs" })).toBeNull();
    expect(linkAddress("open.url", { url: "https://" })).toBeNull();
    expect(linkAddress("share.url", { url: "https://example.com/a" })).toBeNull();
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

describe("links from other apps (flow BRW-24)", () => {
  it("knows the kind of a link by its scheme", () => {
    expect(linkKind("https://a.example/x")).toBe("web");
    expect(linkKind("HTTP://a.example")).toBe("web");
    expect(linkKind("mailto:a@b.example")).toBe("mail");
    expect(linkKind("file:///tmp/a.md")).toBe("file");
    expect(linkKind("ftp://a.example")).toBeNull();
    expect(linkKind(undefined)).toBeNull();
  });
  it("remembers a link choice per kind, and other intents per intent", () => {
    expect(defaultKey("open.url", { url: "https://a.example" })).toBe("open.url:web");
    expect(defaultKey("open.url", { url: "file:///a" })).toBe("open.url:file");
    expect(defaultKey("open.url", { url: "gopher://a" })).toBe("open.url");
    expect(defaultKey("share.url", { url: "https://a.example" })).toBe("share.url");
    expect(choiceNoun("open.url", { url: "https://a.example" })).toBe("web links");
    expect(choiceNoun("share.url", { url: "https://a.example" })).toBe("links");
  });
  it("uses the kind's choice first, then a choice made for every link before kinds", () => {
    const list = [h("dev.mini.browser/view:main"), h("dev.mini.preview/view:main")];
    const web = { url: "https://a.example" };
    expect(rememberedChoice({ "open.url:web": "dev.mini.preview/view:main", "open.url": "dev.mini.browser/view:main" }, "open.url", web, list)?.id).toBe("dev.mini.preview/view:main");
    expect(rememberedChoice({ "open.url": "dev.mini.browser/view:main" }, "open.url", web, list)?.id).toBe("dev.mini.browser/view:main");
    expect(rememberedChoice({ "open.url:file": "dev.mini.preview/view:main" }, "open.url", web, list)).toBeUndefined();
    expect(rememberedChoice({ "share.url": "dev.mini.browser/view:main" }, "share.url", web, list)?.id).toBe("dev.mini.browser/view:main");
  });
  it("opens a link directly when only one app can open it", () => {
    expect(opensDirectly("open.url", [h("dev.mini.browser/view:main")])).toBe(true);
    expect(opensDirectly("open.url", [h("a/x"), h("b/y")])).toBe(false);
    expect(opensDirectly("share.url", [h("a/x")])).toBe(false);
  });
  it("lists the remembered link choices for Settings, kinds first", () => {
    expect(handlerApp("dev.mini.browser/view:main")).toBe("dev.mini.browser");
    expect(linkChoices({ "open.url": "x/view:main", "open.url:file": "dev.mini.editor/view:main", "open.url:web": "dev.mini.browser/view:main", "share.url": "n/a", "open.url:mail": 3 }))
      .toEqual([
        { key: "open.url:web", kind: "web", noun: "web links", handlerId: "dev.mini.browser/view:main", appId: "dev.mini.browser" },
        { key: "open.url:file", kind: "file", noun: "file links", handlerId: "dev.mini.editor/view:main", appId: "dev.mini.editor" },
        { key: "open.url", kind: null, noun: "every other link", handlerId: "x/view:main", appId: "x" },
      ]);
    expect(linkChoices(null)).toEqual([]);
    expect(linkChoices([])).toEqual([]);
  });
});

describe("the preview of what is sent", () => {
  it("shows a page's title, where it is and a little of it", () => {
    expect(sendPreview("share.url", { url: "https://a.example/guides/tea?utm=1#x", title: "Tea", excerpt: "Warm  the\npot." })).toEqual({ title: "Tea", about: "a.example/guides/tea", text: "Warm the pot." });
    expect(sendPreview("share.url", { url: "https://a.example/" })).toEqual({ title: "a.example" });
    expect(sendPreview("open.url", { url: "https://a.example/x" })).toEqual({ title: "a.example" });
    expect(sendPreview("open.url", { url: "file:///tmp/my%20file.rs" })).toEqual({ title: "my file.rs", about: "/tmp" });
    expect(sendPreview("open.url", { url: "file:///tmp/100%.txt" }).title).toBe("100%.txt");
    expect(summarize("open.url", { url: "file:///tmp/100%.txt" })).toBe("/tmp/100%.txt");
  });
  it("takes the first line of a text as its title, and never says it twice", () => {
    expect(sendPreview("share.text", { text: "Offsite\n\nBook the room\nAsk Priya" })).toEqual({ title: "Offsite", text: "Book the room Ask Priya" });
    expect(sendPreview("share.text", { title: "Offsite", text: "Offsite\nBook the room" })).toEqual({ title: "Offsite", text: "Book the room" });
    expect(sendPreview("create.note", { title: "Offsite", text: "Book the room" })).toEqual({ title: "Offsite", text: "Book the room" });
    expect(sendPreview("share.text", { text: "x".repeat(5000) }).title.length).toBe(200);
  });
  it("says when an event is, what comes with a question and how long a block is", () => {
    const day = (d: Date) => d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
    const a = day(new Date(2026, 11, 28)), b = day(new Date(2026, 11, 29));
    expect(eventWhen("2026-12-28", undefined)).toBe(a);
    expect(eventWhen("2026-12-28", "2026-12-28")).toBe(a);
    expect(eventWhen("2026-12-28T10:00", "2026-12-28T11:30")).toBe(`${a}, 10:00 to 11:30`);
    expect(eventWhen(new Date(2026, 11, 28, 22).getTime(), new Date(2026, 11, 29, 1).getTime())).toBe(`${a}, 22:00 to ${b}, 01:00`);
    expect(eventWhen("2026-12-28T10:00", "2026-12-27")).toBe(`${a}, 10:00`);
    expect(eventWhen("soon", "2026-12-28")).toBe("");
    expect(sendPreview("create.event", { title: "Dentist", start: "2026-12-28", notes: "Bring the card" })).toEqual({ title: "Dentist", about: a, text: "Bring the card" });
    expect(sendPreview("create.task", { title: "Call", due: "2026-12-28" }).about).toBe(`Due ${a}`);
    expect(sendPreview("ask.agent", { prompt: "Why?", attachments: [{}, {}] })).toEqual({ title: "Why?", about: "With 2 attachments" });
    expect(sendPreview("focus.start", { title: "Write", minutes: 25 })).toEqual({ title: "Write", about: "25 minutes" });
  });
  it("is empty rather than wrong for data that is not what it says", () => {
    for (const intent of ["share.url", "share.text", "create.task", "create.event", "ask.agent", "share.file", "focus.start", "acme.thing"]) expect(sendPreview(intent, { title: 3, text: {}, url: [], prompt: 1, start: {}, path: null } as Record<string, unknown>)).toEqual({ title: "" });
  });
  it("names the newer intents in words", () => {
    expect([intentVerb("create.event"), intentVerb("focus.start"), intentVerb("share.text")]).toEqual(["New event", "Start a focus block", "Share text"]);
    expect(choiceNoun("create.event", {})).toBe("new events");
  });
});

describe("the app sent to last", () => {
  const list = [h("a/x"), h("b/y"), h("c/z")];
  it("comes first, the rest stay in order", () => {
    expect(lastFirst(list, "b/y")).toEqual({ list: [list[1], list[0], list[2]], last: "b/y" });
    expect(lastFirst(list, undefined)).toEqual({ list, last: null });
    expect(lastFirst(list, "gone/q")).toEqual({ list, last: null });
  });
  it("still counts when that app's one handler moved, not when it has two", () => {
    expect(lastFirst([h("a/x"), h("b/view:new")], "b/y").last).toBe("b/view:new");
    expect(lastFirst([h("a/x"), h("b/view:new"), h("b/view:old")], "b/y").last).toBeNull();
  });
});

describe("handlers that cannot take it yet", () => {
  const phone = h("dev.mini.remote/view:send", { intent: "share.url" }), notes = h("dev.mini.notes/view:capture", { intent: "share.url" });
  it("offers Remote only with a device paired, and asks only when Remote is there", () => {
    expect(needsFacts([notes])).toBe(false);
    expect(needsFacts([notes, phone])).toBe(true);
    expect(usable([notes, phone], { devicePaired: false })).toEqual([notes]);
    expect(usable([notes, phone], { devicePaired: true })).toEqual([notes, phone]);
    expect(needsFacts([h("dev.mini.remote/view:main", { intent: "open.url" })])).toBe(false);
  });
  it("a device counts while its session or its remembered key has not run out", () => {
    expect(pairedNow([[], []], 10)).toBe(false);
    expect(pairedNow([[{ expiresAt: 9 }], []], 10)).toBe(false);
    expect(pairedNow([[], [{ expiresAt: 11 }]], 10)).toBe(true);
  });
});

describe("typing an app's name", () => {
  const list = [["Notes", "Save to Notes"], ["Agent", "Ask the Agent"], ["Board", "Add as a task"], ["Chromium preview", "Open"], ["Browser", "Open here"]].map(([appName, title]) => ({ appName: appName!, title: title! }));
  it("jumps to the app that starts with it, then to a word of its name or title", () => {
    expect(typeAhead(list, "b", 0)).toBe(2);
    expect(typeAhead(list, "br", 2)).toBe(4);
    expect(typeAhead(list, "prev", 0)).toBe(3);
    expect(typeAhead(list, "add as", 0)).toBe(2);
    expect(typeAhead(list, "zz", 0)).toBe(-1);
    expect(typeAhead(list, " ", 0)).toBe(-1);
  });
  it("the same letter again steps through the apps that start with it, and round", () => {
    expect(typeAhead(list, "b", 2)).toBe(4);
    expect(typeAhead(list, "bb", 4)).toBe(2);
  });
});
