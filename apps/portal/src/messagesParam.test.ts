import { describe, expect, it } from "vitest";
import { messagesParam } from "./messagesParam";

describe("params that open Messages", () => {
  it("takes one conversation, with the message in it, or a person to write to", () => {
    expect(messagesParam({ section: "messages", conversation: "c2", message: "m1", to: "Bea" })).toEqual({ conversation: "c2", message: "m1" });
    expect(messagesParam({ section: "messages", to: " bea@acme.test " })).toEqual({ to: "bea@acme.test" });
  });
  it("leaves everything else alone", () => {
    for (const bad of [undefined, null, "messages", { section: "messages" }, { section: "home", to: "Bea" }, { section: "messages", conversation: "../x" }, { section: "messages", to: "a\nb" }, { section: "messages", to: "x".repeat(201) }]) expect(messagesParam(bad)).toBeUndefined();
  });
});
