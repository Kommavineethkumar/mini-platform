// The link "Copy link" puts on the clipboard (core/chatLink.ts): ids only, and only ones the shell will read back.
import { describe, expect, it } from "vitest";
import { chatLink } from "../src/core/chatLink";
import { hasLaunch, parseLaunch } from "../src/core/launch";
import manifest from "../manifest.json";

describe("a link to a chat", () => {
  it("names the chat and its workspace", () => {
    expect(chatLink("conv_0a1b2c3d4e5f6071", "acct_1/ws_b")).toBe("ai://chat/conv_0a1b2c3d4e5f6071?ws=acct_1/ws_b");
    expect(chatLink("conv_1")).toBe("ai://chat/conv_1");
  });
  it("leaves out a workspace it cannot write, and is no link for an id it cannot", () => {
    expect(chatLink("conv_1", "a b&view=panel")).toBe("ai://chat/conv_1");
    for (const bad of ["", "a/b", "a?b", "a&b", "é", "x".repeat(65)]) expect(chatLink(bad), bad).toBeNull();
  });
  it("hands the Agent nothing to write or send", () => {
    const launch = parseLaunch({ conversationId: "conv_1", ws: "local:me" });
    expect(hasLaunch(launch)).toBe(false);
    expect(launch.send).toBe(false);
  });
  it("only the chat view opens from a link clicked outside Mini", () => {
    expect((manifest.views as { id: string; outsideLinks?: boolean }[]).filter((v) => v.outsideLinks !== undefined).map((v) => [v.id, v.outsideLinks])).toEqual([["main", true]]);
  });
});
