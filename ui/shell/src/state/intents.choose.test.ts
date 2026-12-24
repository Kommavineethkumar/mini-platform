// @vitest-environment happy-dom
// What the chooser shows of a send, what "Copy instead" copies, and which app leads.
import type { IntentHandler } from "@mini/types";
import { beforeEach, describe, expect, it } from "vitest";
import { must } from "../testSupport";
import { lastHandler, noteHandler } from "./intentLast";
import { copyable, eventWhen, filterHandlers, lastFirst, needsFacts, sentPreview, usable } from "./intents";

const h = (id: string, appName: string, title: string): IntentHandler => ({ id, appId: id.split("/")[0] ?? "", appName, title, intent: "share.text", kind: "view", icon: "/i.svg" });
const ALL = [h("a/view:m", "Agent", "Ask the Agent about it"), h("e/view:m", "Editor", "Edit as a draft"), h("n/view:c", "Notes", "Save to Notes")];

describe("what is being sent", () => {
  it("shows a text by its title and first three lines, and says how long it is", () => {
    const text = ["Line one", "", "Line  two", "Line three", "Line four"].join("\n");
    expect(sentPreview("share.text", { title: "Plan", text })).toEqual({ title: "Plan", lines: "Line one\nLine two\nLine three", also: `${text.length} characters` });
    const long = sentPreview("share.text", { text: "word ".repeat(2000) });
    expect(must(long.lines).length).toBeLessThanOrEqual(240);
    expect(long.also).toBe("10,000 characters");
    expect(sentPreview("share.text", { text: "Short" })).toEqual({ lines: "Short" });
    // Output and code come as a block: its fences say nothing here.
    expect(sentPreview("share.text", { text: "```ts\nlet a;\n```" })).toEqual({ lines: "let a;" });
  });

  it("shows a link by its title and address, and that words of the page go with it", () => {
    expect(sentPreview("share.url", { url: "https://a.example/x?y=1", title: "Fares", excerpt: "abc" })).toEqual({ title: "Fares", address: "https://a.example/x?y=1", also: "With 3 characters from the page" });
  });

  it("names what goes with a question to the Agent", () => {
    expect(sentPreview("ask.agent", { prompt: "Why?", attachments: [{ title: "Fares" }, { title: "Map" }] })).toEqual({ lines: "Why?", also: "With Fares and 1 more" });
  });

  it("copies only a text or a link, whole", () => {
    expect(copyable("share.text", { text: "a\nb" })).toEqual({ text: "a\nb", what: "text" });
    expect(copyable("open.url", { url: "https://a.example/" })).toEqual({ text: "https://a.example/", what: "link" });
    expect(copyable("share.file", { path: "a.pdf" })).toBeNull();
    expect(copyable("create.task", { title: "T" })).toBeNull();
  });
});

describe("which app leads", () => {
  beforeEach(() => localStorage.clear());

  it("finds an app by its name or by what it does with it, in the order it had", () => {
    expect(filterHandlers(ALL, "ed").map((x) => x.appName)).toEqual(["Editor"]);
    expect(filterHandlers(ALL, "notes save").map((x) => x.appName)).toEqual(["Notes"]);
    expect(filterHandlers(ALL, " ")).toHaveLength(3);
  });

  it("puts the app used last first and leaves the others as they were", () => {
    expect(lastFirst(ALL, "n/view:c").map((x) => x.appName)).toEqual(["Notes", "Agent", "Editor"]);
    expect(lastFirst(ALL, "gone/view:x")).toEqual(ALL);
  });

  it("remembers it per kind of thing, as ids and nothing else", () => {
    noteHandler("share.text", "n/view:c");
    noteHandler("open.url:web", "b/view:main");
    noteHandler("share.text", "e/view:m");
    noteHandler("share.text", "some words that were sent");
    expect(lastHandler("share.text")).toBe("e/view:m");
    expect(lastHandler("open.url:mail")).toBeUndefined();
    expect(localStorage.length).toBe(1);
    expect(JSON.parse(must(localStorage.getItem(must(localStorage.key(0)))))).toEqual({ "open.url:web": "b/view:main", "share.text": "e/view:m" });
  });

  it("reads damaged storage as nothing remembered", () => {
    localStorage.setItem("mini.intents.last.v1", "{oops");
    expect(lastHandler("share.text")).toBeUndefined();
    expect(lastHandler("constructor")).toBeUndefined();
  });
  it("shows a note's first lines without its marks, and its title once", () => {
    expect(sentPreview("share.text", { title: "Budget", text: "# Budget\n\n- [x] Venue **deposit**\n> Keep some aside\n" })).toEqual({ title: "Budget", lines: "Venue deposit\nKeep some aside", also: expect.any(String) });
  });
});

describe("an event or a focus block being sent", () => {
  it("says when it is, and a day with no time is a whole day here", () => {
    const at = new Date(2026, 11, 28, 10).getTime();
    expect(sentPreview("create.event", { title: "Review", notes: "Bring the plan", start: at, end: at + 3_600_000 })).toEqual({ title: "Review", lines: "Bring the plan", also: eventWhen(at, at + 3_600_000) });
    expect(eventWhen(at, at + 3_600_000)).toMatch(/28.*10.*to.*11/);
    expect(eventWhen("2026-12-28", undefined)).toMatch(/28/);
    expect(eventWhen("2026-12-28", undefined)).not.toMatch(/:/);
    expect(eventWhen("soon", null)).toBe("");
    expect(sentPreview("create.event", { title: "Review" })).toEqual({ title: "Review" });
    expect(sentPreview("focus.start", { title: "Write", minutes: 25 })).toEqual({ title: "Write", also: "25 minutes" });
  });
});

describe("an app that cannot take it yet", () => {
  it("is offered once what it needs is there, and only for the kinds that need it", () => {
    const phone = h("dev.mini.remote/view:main", "Remote", "Send to my phone");
    expect(needsFacts(ALL)).toBe(false);
    expect(needsFacts([...ALL, phone])).toBe(true);
    expect(usable([...ALL, phone], { phonePaired: false })).toEqual(ALL);
    expect(usable([...ALL, phone], { phonePaired: true })).toEqual([...ALL, phone]);
    expect(usable([{ ...phone, intent: "open.url" }], { phonePaired: false })).toHaveLength(1);
  });
});
