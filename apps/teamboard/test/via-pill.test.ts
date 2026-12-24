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
  expect(viaWords("dev.mini.constructor")).toEqual({ text: "via dev.mini.constructor", agent: true });
});
