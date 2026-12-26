import { expect, it } from "vitest";
import { switchApps, switchBack, switchedLine, toChange } from "./notificationsBulk";

const row = (appId: string, enabled: boolean) => ({ appId, name: appId, enabled, details: false, firstParty: false });

it("changes only the apps that are not already so, and keeps their details", () => {
  expect(toChange([row("a", true), row("b", false)], false)).toEqual(["a"]);
  expect(switchApps({ a: { details: true } }, ["a", "b"], false)).toEqual({ a: { details: true, enabled: false }, b: { enabled: false } });
});

it("puts them back as they were, and leaves alone what was changed since", () => {
  const was = { a: { enabled: true, details: true }, c: { enabled: false } };
  const now = { a: { enabled: false, details: false }, b: { enabled: false }, c: { enabled: true } };
  expect(switchBack(now, was, ["a", "b"])).toEqual({ a: { enabled: true, details: false }, c: { enabled: true } });
});

it("says how many", () => {
  expect(switchedLine(1, true)).toBe("Notifications from 1 app are on.");
  expect(switchedLine(4, false)).toBe("Notifications from 4 apps are off.");
});
