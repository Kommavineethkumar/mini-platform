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

describe("the manifest's actions for Chat", () => {
  it("the manifest declares both actions with the right side effect and handler, and every description is under 1024 characters", () => {
    const list = find("schedule.events.list.v1");
    expect(list).toMatchObject({ handler: "worker", sideEffect: "none" });
    expect(Object.keys(list.input.properties)).toEqual(["from", "to", "limit"]);
    expect(list.input.required).toBeUndefined();
    const create = find("schedule.event.create.v1");
    expect(CREATE_ACTION).toBe("schedule.event.create.v1");
    expect(create).toMatchObject({ handler: "ui", sideEffect: "local" });
    expect(Object.keys(create.input.properties)).toEqual(["title", "date", "time", "minutes", "notes", "link"]);
    expect(create.input.required).toEqual(["title", "date", "time"]);
    expect(create.output.required).toEqual(["created"]);
    // Nobody can be invited and nothing can be repeated through it.
    expect(Object.keys(create.input.properties)).not.toContain("attendees");
    for (const a of manifest.actions) {
      expect(a.description.length, a.id).toBeLessThan(1024);
      expect(a.title.length, a.id).toBeGreaterThan(0);
    }
  });

  it("chatReadsPrivate defaults to false", () => {
    const s = manifest.settings.find((x) => x.key === "chatReadsPrivate");
    expect(s).toMatchObject({ type: "boolean", default: false, title: "Let Chat read my Only me events" });
    expect(s?.description).toContain("kept out of shared lists and Rooms");
    expect(chatReadsPrivate({})).toBe(false);
    expect(chatReadsPrivate({ chatReadsPrivate: true })).toBe(true);
  });
});

describe("the reminders on/off action in the command bar", () => {
  it("names its one optional field in plain words, so it is not a bare 'Me' box", () => {
    const me = find("schedule.reminder.sync.v1").input.properties.me as { title?: string; description?: string };
    expect(me.title).toBe("Your name in this workspace");
    expect(me.description).toMatch(/leave.*empty/i);
  });
});
