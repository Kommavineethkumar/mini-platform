// What the model is shown of an action's input: all it can use, and nothing it is told to leave alone.
import { expect, it } from "vitest";
import { buildTools, schemaForModel } from "../src/core/tools";
import { installedActions } from "./harness-eval/tasks/world";

type Schema = { properties?: Record<string, Schema>; required?: string[]; description?: string; title?: string };

it("leaves out a label beside a description, never an input that is called title", () => {
  const schema = { type: "object", title: "Form", properties: { title: { type: "string", title: "Name", description: "Its name" }, on: { type: "boolean", title: "Turn on" }, list: { type: "array", items: { type: "object", properties: { x: { type: "string", title: "X", description: "An x" } } } } }, required: ["title"] };
  expect(schemaForModel(schema)).toEqual({ type: "object", title: "Form", properties: { title: { type: "string", description: "Its name" }, on: { type: "boolean", title: "Turn on" }, list: { type: "array", items: { type: "object", properties: { x: { type: "string", description: "An x" } } } } }, required: ["title"] });
});

it("leaves out what Mini fills in, and keeps what is a choice", () => {
  const p = (description: string) => ({ type: "string", description });
  const shown = (properties: object, required: string[] = []) => Object.keys((schemaForModel({ type: "object", properties, required }) as Schema).properties ?? {});
  expect(shown({ a: p("Filled in by the Agent. Leave it out."), b: p("kept as a made link; leave it out. Ids only"), c: p("Agents leave it out"), expectedWorkspace: p("x"), runId: p("x") })).toEqual([]);
  expect(shown({ a: p("One deck. Leave it out for all decks."), b: p("The day. Leave it out when no day was said"), c: p("A name; leave it out and it is the title.") })).toEqual(["a", "b", "c"]);
  expect(shown({ expectedWorkspace: p("x"), a: p("Leave it out.") }, ["expectedWorkspace", "a"])).toEqual(["expectedWorkspace", "a"]);
});

it("keeps every required input of every app's actions, and names each input it hides", () => {
  const actions = installedActions(), { specs, byName } = buildTools(actions, { mode: "full", tables: true, cards: true });
  const hidden = new Set<string>();
  for (const s of specs) {
    const whole = (byName.get(s.name)?.input ?? {}) as Schema, seen = s.inputSchema as Schema;
    for (const r of whole.required ?? []) expect(seen.properties, s.name).toHaveProperty([r]);
    for (const k of Object.keys(whole.properties ?? {})) if (!seen.properties?.[k]) hidden.add(k);
  }
  // A new name here is an input the model can no longer give: right when Mini fills it in, wrong when it is a choice.
  expect([...hidden].sort()).toEqual(["asked", "back", "dayFirst", "dialogText", "expected", "expectedWorkspace", "kinFrom", "kinPage", "runId", "runName", "startedBy", "timeZone", "today", "tzOffsetMinutes", "unattended"]);
});
