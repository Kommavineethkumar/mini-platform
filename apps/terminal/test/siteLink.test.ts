import { expect, it, vi } from "vitest";
vi.mock("@mini/sdk", () => ({ mini: {} }));
const { siteToTell } = await import("../src/siteLink");

it("tells of the session in front, and of the same one as before while that one serves", () => {
  const A = "http://localhost:1/", B = "http://localhost:2/";
  expect(siteToTell(null, [], null)).toBeNull();
  expect(siteToTell(A, [A, B], B)).toBe(A);
  expect(siteToTell(null, [A, B], A)).toBe(A);
  expect(siteToTell(null, [A, B], null)).toBe(B);
  expect(siteToTell(null, [B], A)).toBe(B);
});
