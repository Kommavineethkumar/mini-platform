// What Schedule tells the host about the two actions Chat uses, and the one setting that widens what Chat may read.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CREATE_ACTION } from "../src/askedEvent";
import { chatReadsPrivate } from "../src/agentEvents";

type Action = { id: string; title: string; description: string; handler: string; sideEffect: string; input: { properties: Record<string, unknown>; required?: string[] }; output: { required?: string[] } };
const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as {
  actions: Action[]; settings: Array<{ key: string; type: string; title: string; description: string; default: unknown }>;
};
const find = (id: string): Action => {
  const a = manifest.actions.find((x) => x.id === id);
  if (!a) throw new Error(`${id} is not in the manifest`);
  return a;
};

// A bad merge once put the second view inside the first one's slots: the file still parsed, and Mini refused to install Schedule.
it("has two views, each with slots that are plain names", () => {
  const { views } = manifest as unknown as { views: { id: string; slots: unknown[]; default: unknown }[] };
  expect(views.map((v) => v.id)).toEqual(["main", "meeting"]);
  for (const v of views) { expect(v.slots.every((s) => typeof s === "string")).toBe(true); expect(v.slots).toContain(v.default); }
});

describe("the manifest's actions for Chat", () => {
  it("the manifest declares both actions with the right side effect and handler, and every description is under 1024 characters", () => {
    const list = find("schedule.events.list.v1");
    expect(list).toMatchObject({ handler: "worker", sideEffect: "none" });
    expect(Object.keys(list.input.properties)).toEqual(["from", "to", "limit", "person", "ids", "unattended"]);
    expect(list.input.required).toBeUndefined();
    const create = find("schedule.event.create.v1");
    expect(CREATE_ACTION).toBe("schedule.event.create.v1");
    expect(create).toMatchObject({ handler: "ui", sideEffect: "local" });
    expect(Object.keys(create.input.properties)).toEqual(["title", "date", "time", "until", "minutes", "notes", "where", "link", "label", "remind", "from", "about"]);
    expect(create.input.required).toEqual(["title", "date"]);
    expect(create.output.required).toEqual(["created"]);
    // Nobody can be invited and nothing can be repeated through it.
    expect(Object.keys(create.input.properties)).not.toContain("attendees");
    for (const a of manifest.actions) {
      expect(a.description.length, a.id).toBeLessThan(1024);
      expect(a.title.length, a.id).toBeGreaterThan(0);
    }
  });

  it("the actions for planning a task say what they do: two reads, and one undo that names a single event", () => {
    expect(find("schedule.time.open.v1")).toMatchObject({ handler: "worker", sideEffect: "none", input: { required: ["minutes"] } });
    expect(find("schedule.about.list.v1")).toMatchObject({ handler: "worker", sideEffect: "none", input: { required: ["app", "tasks"] } });
    expect(find("schedule.from.list.v1")).toMatchObject({ handler: "worker", sideEffect: "none", input: { properties: {} }, output: { required: ["events"] } });
    expect(find("schedule.origin.events.v1")).toMatchObject({ handler: "worker", sideEffect: "none", input: { required: ["app", "params"] }, output: { required: ["events"] } });
    expect(find("schedule.about.today.v1")).toMatchObject({ handler: "worker", sideEffect: "none", input: { properties: {} }, output: { required: ["tasks"] } });
    expect(find("schedule.task.events.v1")).toMatchObject({ handler: "worker", sideEffect: "none", input: { required: ["ids"] }, output: { required: ["events", "asOf"] } });
    expect(find("schedule.event.undo.v1")).toMatchObject({ handler: "ui", sideEffect: "local", input: { required: ["id", "version"] } });
    // Moving an event changes one thing; taking it off is asked about, also where an assistant may change things without asking.
    expect(find("schedule.event.change.v1")).toMatchObject({ handler: "ui", sideEffect: "local", input: { required: ["id"] }, output: { required: ["changed"] } });
    expect(find("schedule.event.remove.v1")).toMatchObject({ handler: "ui", sideEffect: "destructive", input: { required: ["id"] }, output: { required: ["removed"] } });
    expect(find("schedule.about.free.v1")).toMatchObject({ handler: "ui", sideEffect: "local", input: { required: ["tasks", "events"] }, output: { required: ["freed"] } });
    expect(find("schedule.about.restore.v1")).toMatchObject({ handler: "ui", sideEffect: "local", input: { required: ["key"] }, output: { required: ["restored"] } });
  });

  it("chatReadsPrivate defaults to false", () => {
    const s = manifest.settings.find((x) => x.key === "chatReadsPrivate");
    expect(s).toMatchObject({ type: "boolean", default: false, title: "Let Chat read my Only me events" });
    expect(s?.description).toContain("kept out of shared lists and Rooms");
    expect(chatReadsPrivate({})).toBe(false);
    expect(chatReadsPrivate({ chatReadsPrivate: true })).toBe(true);
  });
});

describe("the actions Schedule runs for itself", () => {
  it("none of them shows a field to fill in that a person cannot answer (the command bar draws every property as a box)", () => {
    const sync = find("schedule.reminder.sync.v1");
    expect(sync.input.properties).toEqual({});
    expect(sync.title).not.toMatch(/on or off/i);
    expect(find("schedule.reminder.tick.v1").input.properties).toEqual({});
    expect(find("schedule.widget.next.v1").input.properties).toEqual({});
  });

  it("every field of the Schedule actions has a plain description (or a title) so no box is labelled by its key alone", () => {
    for (const a of manifest.actions) {
      for (const [key, p] of Object.entries(a.input.properties as Record<string, { title?: string; description?: string }>)) {
        expect(p.title ?? p.description, `${a.id}.${key}`).toBeTruthy();
      }
    }
  });
});
