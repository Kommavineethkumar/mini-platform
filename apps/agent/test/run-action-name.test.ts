import { describe, expect, it } from "vitest";
import { actionName } from "../src/ui/RunView";

describe("actionName", () => {
  it("shows the action's title, not its id", () => {
    expect(actionName({ id: "agent.conversations.search.v1", title: "Search earlier chats" })).toBe("Search earlier chats");
  });
  it("falls back to the id without its version when there is no title", () => {
    expect(actionName({ id: "agent.conversations.search.v1", title: "agent.conversations.search.v1" })).toBe("agent.conversations.search");
  });
});
