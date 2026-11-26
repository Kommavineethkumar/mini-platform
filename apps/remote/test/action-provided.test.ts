import { expect, it } from "vitest";
import { actionProvided } from "../src/model";

const app = (actions: string[]) => ({ actions: actions.map((id) => ({ id })) }) as never;

it("says an action is provided only when an installed app lists it", () => {
  const snap = { apps: [app(["notes.list.v1"]), app(["agent.ask.v1"])] };
  expect(actionProvided(snap, "agent.ask.v1")).toBe(true);
  expect(actionProvided(snap, "terminal.input.v1")).toBe(false);
});

it("tries the action when no actions are listed at all", () => {
  expect(actionProvided({ apps: [] }, "agent.ask.v1")).toBe(true);
  expect(actionProvided({ apps: [app([])] }, "agent.ask.v1")).toBe(true);
});
