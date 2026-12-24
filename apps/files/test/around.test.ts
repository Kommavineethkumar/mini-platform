import { expect, it } from "vitest";
import { around } from "../src/find/around";

it("starts a found line close to the match, at the start of a word", () => {
  expect(around("ago is this week.md Call the plumber. Book the hotel in Lisbon before Friday.", "lisbon")).toEqual({ before: "…the hotel in ", hit: "Lisbon", after: " before Friday." });
  expect(around(" the kickoff is on Monday ", "kickoff")).toEqual({ before: "the ", hit: "kickoff", after: " is on Monday" });
});

it("shows the match first when the word before it is too long to help", () => {
  expect(around(`${"x".repeat(60)}lisbon`, "lisbon")).toEqual({ before: "…", hit: "lisbon", after: "" });
});

it("shows the words as they came when the match cannot be pointed at", () => {
  expect(around("ΟΔΟΣ plan", "zzz")).toEqual({ before: "", hit: "", after: "ΟΔΟΣ plan" });
  expect(around("İstanbul trip", "trip")).toEqual({ before: "", hit: "", after: "İstanbul trip" });
});
