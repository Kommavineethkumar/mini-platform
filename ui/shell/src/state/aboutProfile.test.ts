// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { withProfile } from "./aboutStore";

it("keeps the hours and zone of a profile the profile's when other words are saved beside them", () => {
  const hours = { from: 540, to: 1080, zone: "Asia/Kolkata" }, value = { v: 1, name: "Ana", does: "Books" };
  expect(withProfile({ ...value, hours }, { hours, hoursFrom: "profile" })).toEqual({ ...value, hours, hoursFrom: "profile" });
  expect(withProfile(value, { hours, hoursFrom: "profile" })).toEqual({ ...value, zone: "Asia/Kolkata", hoursFrom: "profile" });
  expect(withProfile(value, { zone: "Asia/Kolkata", hoursFrom: "profile" })).toEqual({ ...value, zone: "Asia/Kolkata", hoursFrom: "profile" });
  expect(withProfile({ ...value, hours }, { hours })).toEqual({ ...value, hours });
  expect(withProfile(value, null)).toBe(value);
});
