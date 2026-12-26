import { expect, it } from "vitest";
import { viaWords } from "../src/ViaPill";

it("names one of Mini's own apps in words, and never as an agent", () => {
  expect(viaWords("dev.mini.canvas")).toEqual({ text: "from Canvas", agent: false });
  expect(viaWords("dev.mini.checkin")).toEqual({ text: "from Check-ins", agent: false });
  expect(viaWords("dev.mini.teamboard")).toBeNull();
});
it("still says when an agent wrote it", () => {
  expect(viaWords("dev.mini.agent")).toEqual({ text: "via Agent", agent: true });
  expect(viaWords("Cursor")).toEqual({ text: "via Cursor", agent: true });
});
it("says what a rule of the team did, which is no agent", () => {
  expect(viaWords("Team rule")).toEqual({ text: "via a team rule", agent: false });
});
it("never shows an id, and never takes someone else's app for one of Mini's", () => {
  expect(viaWords("dev.mini.constructor")).toEqual({ text: "from Constructor", agent: false });
  expect(viaWords("com.acme.notes")).toEqual({ text: "from Notes (not from Mini)", agent: false });
});
