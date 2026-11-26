import { expect, it } from "vitest";
import { refusalMessage, refusalOf } from "../src/approval";

it("tells a denied request from an unanswered one and from any other failure", () => {
  expect(refusalOf({ code: "request_denied" })).toBe("denied");
  expect(refusalOf({ code: "request_expired" })).toBe("expired");
  expect(refusalOf(new Error("boom"))).toBeNull();
  expect(refusalOf(null)).toBeNull();
});

it("uses the fallback for other failures", () => {
  expect(refusalMessage(new Error("x"), "fallback")).toBe("fallback");
  expect(refusalMessage({ code: "request_denied" }, "fallback")).toContain("didn't allow");
  expect(refusalMessage({ code: "request_expired" }, "fallback")).toContain("Nobody answered");
});
