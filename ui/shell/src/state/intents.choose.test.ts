// @vitest-environment happy-dom
// What the chooser shows of a send, what "Copy instead" copies, and which app leads.
import type { IntentHandler } from "@mini/types";
import { beforeEach, describe, expect, it } from "vitest";
import { must } from "../testSupport";
import { lastHandler, noteHandler, usedHandlers } from "./intentLast";
import { copyable, eventWhen, filterHandlers, needsFacts, ranked, sentPreview, offered } from "./intents";

const h = (id: string, appName: string, title: string): IntentHandler => ({ id, appId: id.split("/")[0] ?? "", appName, title, intent: "share.text", kind: "view", icon: "/i.svg" });
const ALL = [h("a/view:m", "Agent", "Ask the Agent about it"), h("e/view:m", "Editor", "Edit as a draft"), h("n/view:c", "Notes", "Save to Notes")];

const lines = (...text: string[]) => text.map((t) => ({ text: t }));

describe("what is being sent", () => {
  it("shows a text by its title and first lines, and says how long it is", () => {
    const text = ["Line one", "", "Line  two", "Line three", "Line four", "Line five"].join("\n");
    expect(sentPreview("share.text", { title: "Plan", text })).toEqual({ title: "Plan", lines: lines("Line one", "Line two", "Line three", "Line four"), also: "10 words" });
    const long = sentPreview("share.text", { text: "word ".repeat(1200) });
    expect(must(long.lines?.[0]).text.length).toBeLessThanOrEqual(260);
    expect(long.also).toBe("1,200 words");
    expect(sentPreview("share.text", { text: "Short" })).toEqual({ lines: lines("Short") });
    expect(sentPreview("share.text", { title: "Short", text: "Short" })).toEqual({ lines: lines("Short") });
  });

  it("shows a link by its title and address, and that words of the page go with it", () => {
    expect(sentPreview("share.url", { url: "https://a.example/x?y=1", title: "Fares", excerpt: "abc" })).toEqual({ title: "Fares", address: "https://a.example/x?y=1", also: "With words from the page" });
  });

  it("names what goes with a question to the Agent", () => {
    expect(sentPreview("ask.agent", { prompt: "Why?", attachments: [{ title: "Fares" }, { title: "Map" }] })).toEqual({ lines: lines("Why?"), also: "With Fares and 1 more" });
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

  it("is the one used last, then the ones used often, then the others as they were", () => {
    const names = (r: ReturnType<typeof ranked>) => [r.handlers.map((x) => x.appName), r.known];
    const all = [...ALL, h("t/view:m", "Trips", "Add to a trip")];
    expect(names(ranked(all, "n/view:c"))).toEqual([["Notes", "Agent", "Editor", "Trips"], 1]);
    expect(names(ranked(all, "n/view:c", { "t/view:m": 5, "e/view:m": 7, "a/view:m": 1 }))).toEqual([["Notes", "Editor", "Trips", "Agent"], 3]);
    expect(ranked(all, "gone/view:x", { "gone/view:x": 9 })).toEqual({ handlers: all, known: 0 });
  });

  it("remembers it per kind of thing, as ids and nothing else", () => {
    noteHandler("share.text", "n/view:c");
    noteHandler("open.url:web", "b/view:main");
    noteHandler("share.text", "e/view:m");
    noteHandler("share.text", "some words that were sent");
    expect(lastHandler("share.text")).toBe("e/view:m");
    expect(lastHandler("open.url:mail")).toBeUndefined();
    expect(JSON.parse(must(localStorage.getItem("mini.intents.last.v1")))).toEqual({ "open.url:web": "b/view:main", "share.text": "e/view:m" });
    expect(JSON.parse(must(localStorage.getItem("mini.intents.used.v1")))).toEqual({ "open.url:web": { "b/view:main": 1 }, "share.text": { "n/view:c": 1, "e/view:m": 1 } });
    expect(localStorage.length).toBe(2);
  });

  it("counts how often, and what is done now outweighs what was done long ago", () => {
    for (let i = 0; i < 40; i++) noteHandler("share.text", "n/view:c");
    noteHandler("share.text", "e/view:m");
    noteHandler("share.text", "n/view:c");
    expect(usedHandlers("share.text")).toEqual({ "n/view:c": 20 });
    for (let i = 0; i < 20; i++) noteHandler("share.text", `x${i}/view:m`);
    expect(Object.keys(usedHandlers("share.text"))).toHaveLength(12);
    expect(usedHandlers("share.text")).toMatchObject({ "n/view:c": 20, "x19/view:m": 1 });
    expect(usedHandlers("open.url:web")).toEqual({});
  });

  it("reads damaged storage as nothing remembered", () => {
    localStorage.setItem("mini.intents.last.v1", "{oops");
    expect(lastHandler("share.text")).toBeUndefined();
    expect(lastHandler("constructor")).toBeUndefined();
    localStorage.setItem("mini.intents.used.v1", JSON.stringify({ "share.text": { "n/view:c": "many", "e/view:m": -1, "a/view:m": 3 }, x: [1] }));
    expect(usedHandlers("share.text")).toEqual({ "a/view:m": 3 });
    expect(usedHandlers("constructor")).toEqual({});
  });
  it("shows a note's first lines without its marks, and its title once", () => {
    expect(sentPreview("share.text", { title: "Budget", text: "# Budget\n\n- [x] Venue **deposit**\n> Keep some aside\n" })).toEqual({ title: "Budget", lines: [{ text: "Venue deposit", mark: "done" }, { text: "Keep some aside" }] });
  });
});

describe("an event or a focus block being sent", () => {
  it("says when it is, and a day with no time is a whole day here", () => {
    const at = new Date(2026, 11, 28, 10).getTime();
    expect(sentPreview("create.event", { title: "Review", notes: "Bring the plan", start: at, end: at + 3_600_000 })).toEqual({ title: "Review", lines: lines("Bring the plan"), also: eventWhen(at, at + 3_600_000) });
    expect(eventWhen(at, at + 3_600_000)).toMatch(/28.*10.*to.*11/);
    expect(eventWhen("2026-12-28", undefined)).toMatch(/28/);
    expect(eventWhen("2026-12-28", undefined)).not.toMatch(/:/);
    expect(eventWhen("soon", null)).toBe("");
    expect(sentPreview("create.event", { title: "Review" })).toEqual({ title: "Review" });
    expect(sentPreview("focus.start", { title: "Write", minutes: 25 })).toEqual({ title: "Write", also: "25 minutes" });
  });
});

describe("an app that needs a step first", () => {
  const phone = h("dev.mini.remote/view:main", "Remote", "Send to my phone");
  it("says which, only for the kinds that need it, and is left out where it cannot work", () => {
    expect(needsFacts(ALL)).toBe(false);
    expect(needsFacts([...ALL, phone])).toBe(true);
    expect(offered([...ALL, phone], { phonePaired: "yes" })).toEqual([...ALL, phone]);
    expect(offered([...ALL, phone], { phonePaired: "not-yet" })).toEqual([...ALL, { ...phone, first: "Connect a phone first" }]);
    expect(offered([...ALL, phone], { phonePaired: "no" })).toEqual(ALL);
    expect(offered([{ ...phone, intent: "open.url" }], { phonePaired: "no" })).toEqual([{ ...phone, intent: "open.url" }]);
  });
  it("offers Files for words only where a team can have them", () => {
    const files = h("dev.mini.files/view:main", "Files", "Share with your team");
    expect([needsFacts([files]), needsFacts([files], "phonePaired")]).toEqual([true, false]);
    expect(offered([...ALL, files], { phonePaired: "no", teamFiles: "yes" })).toEqual([...ALL, files]);
    expect(offered([...ALL, files], { phonePaired: "no", teamFiles: "no" })).toEqual(ALL);
  });
  it("stands last, however lately or often it was used, until the step is done", () => {
    const list = [phone, ...ALL], used = { [phone.id]: 9 };
    const wait = ranked(offered(list, { phonePaired: "not-yet" }), phone.id, used);
    expect([wait.handlers.at(-1)?.id, wait.handlers.length, wait.known]).toEqual([phone.id, list.length, 0]);
    const there = ranked(offered(list, { phonePaired: "yes" }), phone.id, used);
    expect([there.handlers[0]?.id, there.known]).toEqual([phone.id, 1]);
  });
});
