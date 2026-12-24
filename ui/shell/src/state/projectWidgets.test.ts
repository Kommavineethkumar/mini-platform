// The widgets that go with a project: set to the project's own things where the apps offer them, honest where they do not.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { WidgetOption } from "@mini/types";
import { asSidebar, choiceFor, projectWidgets, PROJECT_PLAN, toAsk, type Offered } from "./projectWidgets";
import type { ProjectItem } from "./projects";

const manifest = (app: string) => JSON.parse(readFileSync(new URL(`../../../../apps/${app.replace("dev.mini.", "")}/manifest.json`, import.meta.url), "utf8")) as { name: string; widgets: { id: string; title: string; placements?: string[]; options?: WidgetOption[] }[] };
const offered: Offered[] = PROJECT_PLAN.map((x) => {
  const m = manifest(x.app), w = m.widgets.find((v) => v.id === x.widget);
  if (!w) throw new Error(`${x.app} has no widget ${x.widget}`);
  return { app: x.app, appName: m.name, widget: x.widget, title: w.title, options: w.options ?? [] };
});
const note = (id: string): ProjectItem => ({ appId: "dev.mini.notes", id, kind: "item", title: id, addedAt: 0 });
const said = (l: ReturnType<typeof projectWidgets>) => l.map((w) => [w.widget, w.shows, w.input]);

describe("the plan", () => {
  it("names widgets and options that the apps have, for the sidebar", () => {
    for (const x of PROJECT_PLAN) {
      const w = manifest(x.app).widgets.find((v) => v.id === x.widget);
      expect(w?.placements).toContain("sidebar");
      expect(w?.options?.some((o) => o.id === x.option), `${x.app}/${x.widget} ${x.option}`).toBe(true);
    }
  });
});

describe("a team's project", () => {
  const p = { name: "Website", team: "a1/p1", items: [] };
  it("has its own board, open or not, and the calendar the team shares, without asking for them", () => {
    expect(toAsk(p, offered).map((x) => x.widget)).toEqual(["todos", "days"]);
    expect(said(projectWidgets(p, offered, {}))).toEqual([["my-open", "Website", { project: "a1/p1" }], ["todos", "Every note", undefined], ["next", "Shared with the team", { calendar: "shared" }]]);
  });
});

describe("a person's own project", () => {
  const p = { name: "Lisbon", items: [note("n2")] };
  it("shows the note it holds and the event it is named in", () => {
    expect(toAsk(p, offered)).toHaveLength(4);
    const list = projectWidgets(p, offered, {
      "dev.mini.notes/todos": [{ value: "n1", label: "Lisbon packing" }, { value: "n2", label: "Things to book" }],
      "dev.mini.schedule/days": [{ value: "e1", label: "Dentist" }, { value: "e2", label: "Fly to Lisbon!" }],
    });
    expect(said(list)).toEqual([["my-open", "This board", undefined], ["todos", "Things to book", { note: "n2" }], ["next", "Every event", undefined], ["days", "Fly to Lisbon!", { event: "e2" }]]);
    expect(list.map((w) => w.own)).toEqual([false, true, false, true]);
    const kept = asSidebar(list);
    expect(kept.map((w) => [w.widget, w.size, w.input])).toEqual([["my-open", "m", undefined], ["todos", "m", { note: "n2" }], ["next", "m", undefined], ["days", "m", { event: "e2" }]]);
    expect(new Set(kept.map((w) => w.id)).size).toBe(4);
  });
  it("leaves out an app that is not here", () => {
    expect(projectWidgets(p, offered.filter((o) => o.app !== "dev.mini.schedule"), {}).map((w) => w.widget)).toEqual(["my-open", "todos"]);
  });
});

it("matches whole names only, whatever the accents, and nothing for a name that says nothing", () => {
  const list = [{ value: "", label: "Art" }, { value: "a", label: "Party plans" }, { value: "b", label: "Café  tour" }, { value: "c", label: "art" }];
  expect(choiceFor({ name: "Art", items: [] }, "x", list)?.value).toBe("c");
  expect(choiceFor({ name: "cafe tour", items: [] }, "x", list)?.value).toBe("b");
  expect(choiceFor({ name: "Part", items: [] }, "x", list)).toBeUndefined();
  expect(choiceFor({ name: "🎨", items: [] }, "x", list)).toBeUndefined();
});
