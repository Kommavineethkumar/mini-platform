import { describe, expect, it } from "vitest";
import { actionName, traceActionName } from "../src/ui/RunView";

describe("actionName", () => {
  it("shows the action's title, not its id", () => {
    expect(actionName({ id: "agent.conversations.search.v1", title: "Search earlier chats" })).toBe("Search earlier chats");
  });
  it("falls back to the id without its version when there is no title", () => {
    expect(actionName({ id: "agent.conversations.search.v1", title: "agent.conversations.search.v1" })).toBe("agent.conversations.search");
  });
});

describe("traceActionName", () => {
  const c = { state: { actions: [{ id: "agent.conversations.search.v1", title: "Search agent conversations" }] } } as never;
  it("names a listed action by its title", () => {
    expect(traceActionName(c, "agent.conversations.search.v1")).toBe("Search agent conversations");
  });
  it("falls back to the id without its version for an action the app no longer lists", () => {
    expect(traceActionName(c, "gone.thing.v2")).toBe("gone.thing");
  });
});
