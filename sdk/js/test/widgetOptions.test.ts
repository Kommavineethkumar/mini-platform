// What a person may choose about a widget. The manifest cases are shared with crates/mini-contract/src/widget_options.rs.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findWidgetChoices, readWidgetChoices, readWidgetMore, readWidgetNone, widgetChoiceNote, widgetOptionProblems, widgetOptionValue, widgetTitleParts, withWidgetOption, type WidgetOption } from "@mini/types";
import { checkWidgetData } from "../src/widgets";
import { checkManifest } from "../src/vite";

interface Case { name: string; options: unknown; problem: string | null }
const doc = JSON.parse(readFileSync(new URL("../contract/widget-options.cases.json", import.meta.url), "utf8")) as { actions: Record<string, string>; cases: Case[] };
const actions = Object.entries(doc.actions).map(([id, sideEffect]) => ({ id, sideEffect }));

const NOTE: WidgetOption = { id: "note", label: "Note", kind: "choice", choices: [{ value: "", label: "Every note" }], from: "thing.list.v1" };
const DAYS: WidgetOption = { id: "days", label: "Days ahead", kind: "number", default: 7, min: 1, max: 60 };
const WHOLE: WidgetOption = { id: "whole", label: "Whole days", kind: "switch", default: true };
const ALL = [NOTE, DAYS, WHOLE];

describe("the options of a widget in the manifest", () => {
  it.each(doc.cases)("$name", ({ options, problem }) => {
    expect(widgetOptionProblems(options, actions)[0] ?? null).toBe(problem);
  });

  it("`mini app check` says which widget", () => {
    const m = { schema: "mini.app/v1", id: "dev.acme.thing", name: "Thing", version: "1.0.0", publisher: { id: "acme", name: "Acme" }, entry: { ui: "ui/index.html" }, views: [], actions: [{ id: "thing.w.v1", title: "W", sideEffect: "none" }], capabilities: [],
      widgets: [{ id: "a", title: "A", action: "thing.w.v1", options: [{ ...NOTE, from: "nope.v1" }] }] };
    expect(checkManifest(m)).toContain("widgets[0]: option note: from nope.v1 is not one of this app's actions");
  });
});

describe("the settings a choice makes", () => {
  it("keeps only what differs from the default, always in the same order", () => {
    const a = withWidgetOption(ALL, withWidgetOption(ALL, undefined, "days", 14), "note", "n1");
    const b = withWidgetOption(ALL, withWidgetOption(ALL, undefined, "note", "n1"), "days", 14);
    expect(JSON.stringify(a)).toBe('{"note":"n1","days":14}');
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    expect(withWidgetOption(ALL, withWidgetOption(ALL, a, "note", ""), "days", 7)).toBeUndefined();
    expect(withWidgetOption(ALL, undefined, "whole", false)).toEqual({ whole: false });
  });

  it("leaves settings alone that are no option", () => {
    expect(withWidgetOption(ALL, { limit: 3, note: "n1" }, "note", "")).toEqual({ limit: 3 });
  });

  it("takes a value of the wrong kind or out of range for nothing chosen", () => {
    expect(widgetOptionValue(DAYS, { days: 99 })).toBe(7);
    expect(widgetOptionValue(WHOLE, { whole: "no" })).toBe(true);
    expect(widgetOptionValue(NOTE, { note: 3 })).toBe("");
  });
});

describe("what `from` answers", () => {
  it("is read leniently: no repeats, at most a hundred, long words cut", () => {
    const many = Array.from({ length: 150 }, (_, i) => ({ value: `v${i}`, label: `Note ${i}` }));
    expect(readWidgetChoices({ choices: many })).toHaveLength(100);
    expect(readWidgetChoices({ choices: [{ value: "a", label: " Launch\nplan ", hint: "3 open", other: 1 }, { value: "a", label: "Again" }, { value: "b", label: " " }, null, { value: 3, label: "x" }] }))
      .toEqual([{ value: "a", label: "Launch plan", hint: "3 open" }]);
    expect([...(readWidgetChoices({ choices: [{ value: "a", label: "x".repeat(300) }] })[0]?.label ?? "")]).toHaveLength(80);
    expect(readWidgetChoices("no")).toEqual([]);
    expect(readWidgetNone({ choices: [], none: " Add a label\nto a task. " })).toBe("Add a label to a task.");
    expect([readWidgetNone({ choices: [] }), readWidgetNone({ none: 3 }), readWidgetNone({ none: "x".repeat(161) }), readWidgetNone("no")]).toEqual([undefined, undefined, undefined, undefined]);
  });
});

describe("finding one of many", () => {
  const list = [{ value: "a", label: "Café list" }, { value: "b", label: "Packing for Goa", hint: "Pinned" }, { value: "c", label: "Goa in May" }];
  const names = (typed: string) => findWidgetChoices(list, typed).map((c) => c.value).join("");
  it("takes every typed word, in any order, without accents or capitals; names that begin so come first", () => {
    expect([names(""), names("goa"), names("GOA pack"), names("cafe"), names("pinned"), names("goa x")]).toEqual(["abc", "cb", "b", "a", "b", ""]);
  });
  it("an answer says when it left some out", () => {
    expect([readWidgetMore({ choices: [], more: true }), readWidgetMore({ choices: [], more: 1 }), readWidgetMore({}), readWidgetMore(null)]).toEqual([true, false, false, false]);
  });
});

describe("what a card is called and says about its choice", () => {
  const BOARD: WidgetOption = { id: "board", label: "Event", kind: "choice", choices: [{ value: "", label: "The next one" }], title: true };
  it("is the widget and the choice, or the choice alone for an option that is the title", () => {
    expect(widgetTitleParts(ALL, "To-dos", " Launch\nplan ")).toEqual({ name: "To-dos", choice: "Launch plan", said: "To-dos · Launch plan" });
    expect(widgetTitleParts([BOARD], "One event", "Goa")).toEqual({ choice: "Goa", said: "Goa" });
    expect([widgetTitleParts([BOARD], "One event", undefined), widgetTitleParts([BOARD], "One event", " ")].map((t) => t.said)).toEqual(["One event", "One event"]);
    expect([...widgetTitleParts([BOARD], "One event", "x".repeat(200)).said]).toHaveLength(60);
  });
  it("says what is gone, and names the button for what is still to choose", () => {
    expect(widgetChoiceNote(ALL, { gone: "note" })).toEqual({ text: "That note is not here. Showing: Every note.", button: "Choose" });
    expect(widgetChoiceNote(ALL, { gone: "note", ask: "note" })).toEqual({ text: "That note is not here.", button: "Choose another" });
    expect([widgetChoiceNote([BOARD], { ask: "board" }), widgetChoiceNote(ALL, { text: "x" }), widgetChoiceNote(ALL, { ask: "nope" }), widgetChoiceNote(ALL, undefined)]).toEqual([{ button: "Choose an event" }, null, null, null]);
  });
});

describe("what a widget's data says was chosen", () => {
  it("is text or the option that is gone", () => {
    const data = (chosen: unknown) => checkWidgetData({ kind: "metric", value: 1, chosen });
    expect(data({ text: "Website" })).toBeNull();
    expect(data({ gone: "note" })).toBeNull();
    expect(data({ ask: "note" })).toBeNull();
    expect(data({ text: 3 })).toBe("chosen needs text, gone or ask");
    expect(data("Website")).toBe("chosen needs text, gone or ask");
  });
});
