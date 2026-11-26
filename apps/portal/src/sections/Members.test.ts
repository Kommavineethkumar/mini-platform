import { describe, expect, it } from "vitest";
import { plainReason } from "./Members";

describe("plainReason", () => {
  it("turns a transport failure into a next step", () => {
    expect(plainReason(new Error("Could not reach the portal: io: Connection refused (os error 61)"))).toBe("Mini cannot reach the portal right now. Check your connection and try again.");
  });
  it("keeps the portal's own sentence", () => {
    expect(plainReason(new Error("That person is already a member."))).toBe("That person is already a member.");
  });
  it("never returns an empty message", () => {
    expect(plainReason(new Error(""))).toBe("Something went wrong. Try again.");
  });
});
