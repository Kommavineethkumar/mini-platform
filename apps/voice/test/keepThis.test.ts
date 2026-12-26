// What "Keep this" sends for each kind of text, and that its way back reads only what it should.
import { describe, expect, it } from "vitest";
import { dayNamed, keepRequest, listenBack, readListen, sourceOf } from "../src/core/keepThis";
import { parseSource, sourceView, type SourceRef } from "@mini/sdk/source";
import type { ToRead } from "../src/core/readAloud";
import { citesOf } from "../../notes/src/sources/parse";

const NOW = new Date(2026, 11, 24, 9).getTime();
const from = (app: string, params: Record<string, unknown>, title = "Deep-sea vents"): ToRead => ({ title, text: "x", from: app, back: { view: "main", params } });
const pdf = from("dev.mini.reader", { path: "papers/vents.pdf", page: 3 });

describe("a note", () => {
  it("has a source line that Notes can open again, for a PDF", () => {
    const { data } = keepRequest("note", "Vents are hot.", pdf, "Deep-sea vents", 4, NOW);
    expect(data).toEqual({ text: "> Vents are hot.\n\n> — Source: Deep-sea vents · papers/vents.pdf, page 3 · via Reader" });
    expect(citesOf(data.text as string)[0]).toMatchObject({ place: { kind: "document", path: "papers/vents.pdf", page: 3 }, via: "Reader" });
  });
  it("names an answer or a note, and says nothing of pasted words", () => {
    expect(keepRequest("note", "Yes.", from("dev.mini.agent", { conversationId: "c1" }, "Offsite"), "Offsite", 0, NOW).data.text).toBe("> Yes.\n\n> — Source: Offsite · via Agent");
    expect(keepRequest("note", "Yes.", { title: "", text: "Yes.", from: "" }, "Yes.", 0, NOW).data).toEqual({ text: "> Yes." });
  });
});

describe("a task", () => {
  it("says where it is from, with the day the sentence names", () => {
    expect(keepRequest("task", "Send the report by Monday.", pdf, "Deep-sea vents", 2, NOW)).toMatchObject({ intent: "create.task", data: { title: "Send the report by Monday.", due: "2026-12-28", notes: "From “Deep-sea vents”, page 3" } });
  });
});

describe("the day it names", () => {
  it("is one that can still come, not a time in a story", () => {
    expect(dayNamed("The mill opens again on 2027-01-05.", NOW)?.start).toBe("2027-01-05");
    expect(dayNamed("Doors open on Friday at 10:30.", NOW)?.start).toBe("2026-12-25T10:30");
    for (const t of ["A miller could be up at noon on one day.", "They landed on 5 March 1944.", "It closed on 2020-01-05.", "He woke at 6:15.", "Nothing here."]) expect(dayNamed(t, NOW), t).toBeUndefined();
  });
});

describe("the way back", () => {
  it("holds ids only and reads back as it was written", () => {
    const { params } = listenBack(pdf, 7);
    expect(readListen(params)).toEqual({ id: expect.stringMatching(/^[a-z0-9]+$/), at: 7, source: { kind: "document", path: "papers/vents.pdf", page: 3 } });
    expect(JSON.stringify(params)).not.toContain("Deep-sea");
  });
  it.each<[string, ToRead, SourceRef]>([
    ["a page", from("dev.mini.browser", { url: "https://a.example/tea" }), { kind: "page", url: "https://a.example/tea" }],
    ["a page known by its title", { title: "Tea", text: "", from: "dev.mini.focus", page: { url: "https://a.example/tea", host: "a.example", excerpt: false } }, { kind: "page", url: "https://a.example/tea" }],
    ["a PDF", pdf, { kind: "document", path: "papers/vents.pdf", page: 3 }],
    ["a PDF without its page", from("dev.mini.reader", { path: "papers/vents.pdf" }), { kind: "document", path: "papers/vents.pdf" }],
    ["a note", from("dev.mini.notes", { noteId: "n1" }), { kind: "note", id: "n1" }],
    ["a chat", from("dev.mini.agent", { conversationId: "c1" }), { kind: "chat", id: "c1" }],
  ])("leads to %s", (_, what, place) => {
    expect(readListen(listenBack(what, 1).params)?.source).toEqual(place);
    expect(readListen(keepRequest("task", "Vents are hot.", what, "Vents", 1, NOW).data.back && (keepRequest("task", "Vents are hot.", what, "Vents", 1, NOW).data.back as { params: unknown }).params)?.source).toEqual(place);
  });
  it("takes every kind of place that Mini has, and each opens somewhere", () => {
    const all: { [K in SourceRef["kind"]]: SourceRef } = { page: { kind: "page", url: "https://a.example/" }, document: { kind: "document", path: "a.pdf", page: 2 }, file: { kind: "file", path: "talks/a.txt" }, note: { kind: "note", id: "n1" }, chat: { kind: "chat", id: "c1" }, task: { kind: "task", id: "t1" }, event: { kind: "event", id: "e1", day: "2026-12-24" }, board: { kind: "board", id: "b1" }, session: { kind: "session", id: "s1" }, app: { kind: "app", id: "a1" } };
    for (const place of Object.values(all)) { expect(readListen({ listen: { id: "abcd1", at: 0, source: place } })?.source).toEqual(place); expect(parseSource(place)).toEqual(place); expect(sourceView(place).app).toMatch(/^dev\.mini\./); }
  });
  it("is nothing, or has no source, when it is not one", () => {
    for (const p of [null, {}, { listen: 1 }, { listen: { id: "../x", at: 0 } }, { listen: { id: "", at: 0 } }]) expect(readListen(p)).toBeNull();
    expect(readListen({ listen: { id: "abcd1", at: -3, source: { kind: "page", url: "javascript:alert(1)" } } })).toEqual({ id: "abcd1", at: 0 });
    expect(sourceOf(from("com.example.other", { url: "https://a.example/" }))).toBeNull();
  });
});
