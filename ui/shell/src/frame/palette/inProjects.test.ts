// Where "In Kitchen" stands in the palette's list: what the list had stays, in the order it had.
import { describe, expect, it } from "vitest";
import type { CrossHit } from "../../state/crossSearch";
import { findInProjects, type Elsewhere } from "../../state/projectFind";
import type { Project } from "../../state/projects";
import type { PaletteItem, PaletteKind } from "../../state/rank";
import type { PaletteGroup } from "./bar";
import { placeInProjects, twinOf } from "./inProjects";
import { PINNED_GROUP_KEY } from "./pins";

const NOTES = "dev.mini.notes";
const kitchen: Project = { id: "pj_kitchen0", name: "Kitchen", color: "blue", apps: [], openedAt: 0, createdAt: 0, items: [{ appId: NOTES, id: "q", kind: "item", title: "Quote", addedAt: 2 }, { appId: NOTES, id: "t", kind: "item", title: "Tiles", addedAt: 1 }] };
const OPENS: PaletteItem = { id: `command:projects.open:${kitchen.id}`, kind: "view", title: "Open project: Kitchen" };
const row = (kind: PaletteKind, title: string, id = `${kind}:${title}`): PaletteItem => ({ id, kind, title });
const noteRow = (title: string, ref: string, close?: string): PaletteItem => ({ id: `note:${ref}`, kind: "note", title, data: { id: `note:${ref}`, kind: "note", title, appId: NOTES, ref, ...(close ? { close } : {}) } satisfies CrossHit });
const g = (items: PaletteItem[], key?: string): PaletteGroup => ({ kind: items[0]?.kind ?? "view", title: "x", items, ...(key ? { key } : {}) });
const ASK = g([row("agent", "Ask the agent: kitchen quote", "agent:ask")]);
const place = (groups: PaletteGroup[], query: string, elsewhere: Elsewhere | null = null, list = [kitchen]) =>
  placeInProjects(groups, { query, finding: findInProjects(list, query), elsewhere, appName: () => "Notes", opens: (id) => (id === kitchen.id ? OPENS : undefined) }).map((x) => x.items.map((i) => i.title));

describe("where the group stands", () => {
  it("leads over rows the words do not name, and before what takes any words", () => {
    expect(place([g([noteRow("Shopping", "s")]), ASK], "kitchen quote")).toEqual([["Quote"], ["Shopping"], ["Ask the agent: kitchen quote"]]);
    expect(place([ASK], "kitchen quote")).toEqual([["Quote"], ["Ask the agent: kitchen quote"]]);
  });
  it("stands under a first row the words name, and the rest keep their order", () => {
    expect(place([g([noteRow("Kitchen quote", "k"), noteRow("Kitchen quotes", "k2")]), g([row("tab", "Other")])], "kitchen quote")).toEqual([["Kitchen quote"], ["Quote"], ["Kitchen quotes"], ["Other"]]);
  });
  it("named alone: the project, then its latest, and its command is listed once", () => {
    expect(place([g([OPENS, row("view", "Kitchen sink settings")])], "kitchen")).toEqual([["Open project: Kitchen", "Quote", "Tiles"], ["Kitchen sink settings"]]);
  });
  it("called like an app or a command, that app or command stays first", () => {
    const app = row("app", "Kitchen", "app:x.kitchen"), cmd = row("view", "Open kitchen", "command:kitchen");
    expect(place([g([app]), g([OPENS])], "kitchen")).toEqual([["Kitchen"], ["Open project: Kitchen", "Quote", "Tiles"]]);
    expect(place([g([cmd]), g([OPENS])], "kitchen")[0]).toEqual(["Open kitchen"]);
  });
  it("goes under what the palette placed for a reason of its own: a sum, a pinned row, a group with its own heading", () => {
    expect(place([g([row("calc", "4")]), g([row("view", "Pinned")], PINNED_GROUP_KEY), g([row("view", "Make a note")], "launcher:make"), ASK], "kitchen quote")).toEqual([["4"], ["Pinned"], ["Make a note"], ["Quote"], ["Ask the agent: kitchen quote"]]);
  });
  it("leaves the project's command where the person pinned it", () => {
    expect(place([g([OPENS], PINNED_GROUP_KEY)], "kitchen")).toEqual([["Open project: Kitchen"], ["Quote", "Tiles"]]);
  });
  it("leaves out what the list has already, and never takes it from there", () => {
    expect(place([g([noteRow("Kitchen", "q")])], "kitchen")).toEqual([["Kitchen"], ["Open project: Kitchen", "Tiles"]]);
    expect(place([g([noteRow("Kitchen quote", "q")])], "kitchen quote")).toEqual([["Kitchen quote"]]);
    expect(twinOf(`in-project:${kitchen.id}:${NOTES}:q`, [kitchen], [row("app", "Notes"), noteRow("Kitchen quote", "q")])).toBe(1);
    expect(twinOf("note:q", [kitchen], [noteRow("Kitchen quote", "q")])).toBe(-1);
  });
  it("does not guess at a slip when the words as typed name something", () => {
    expect(place([g([noteRow("Kitchn quote", "z")])], "kitchn quote")).toEqual([["Kitchn quote"]]);
    expect(place([ASK], "kitchn quote")).toEqual([["Quote"], ["Ask the agent: kitchen quote"]]);
  });
});

describe("a project in another workspace", () => {
  const away = (named = true): Elsewhere => ({ context: { workspace: "home" }, label: "Home", named, hit: { project: { ...kitchen, name: "Garden" }, items: [], total: 2, alone: false, exact: true, close: false } });
  it("is one row, only when nothing here is any good, before what takes any words", () => {
    expect(place([ASK], "garden quote", away())).toEqual([["Garden is in Home"], ["Ask the agent: kitchen quote"]]);
    expect(place([g([noteRow("Guess", "s", "garden quite")]), ASK], "garden quote", away())).toEqual([["Guess"], ["Garden is in Home"], ["Ask the agent: kitchen quote"]]);
    expect(place([g([noteRow("Shopping", "s")]), ASK], "garden quote", away())).toEqual([["Shopping"], ["Ask the agent: kitchen quote"]]);
    expect(place([ASK], "kitchen quote", away())[0]).toEqual(["Quote"]);
  });
  it("says only the workspace where the project may not be named", () => {
    expect(JSON.stringify(place([ASK], "garden quote", away(false)))).not.toContain("Garden");
  });
});
