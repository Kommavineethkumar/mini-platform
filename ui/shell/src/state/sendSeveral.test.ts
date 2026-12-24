import type { IntentHandler } from "@mini/types";
import { expect, it } from "vitest";
import { handedWords, inTurn, togglePlace } from "./sendSeveral";

const h = (id: string, kind: "action" | "view"): IntentHandler => ({ id, appId: id, appName: id, title: id, intent: "share.text", kind, icon: "" });

it("hands it to what only does something first, and leaves the view picked last in front", () => {
  expect(inTurn([h("v1", "view"), h("a1", "action"), h("v2", "view"), h("a2", "action")]).map((x) => x.id)).toEqual(["a1", "a2", "v1", "v2"]);
});

it("picks up to three, and one more changes nothing", () => {
  let picked: string[] = [];
  for (const id of ["a", "b", "c", "d"]) picked = togglePlace(picked, id);
  expect(picked).toEqual(["a", "b", "c"]);
  expect(togglePlace(picked, "b")).toEqual(["a", "c"]);
});

it("names every app in one notice, and what became of each", () => {
  expect(handedWords([{ name: "Board", status: "ok" }, { name: "Notes", status: "ok" }, { name: "Schedule", status: "ok" }])).toEqual({ text: "Sent to Board, Notes and Schedule.", ok: true });
  expect(handedWords([{ name: "Board", status: "pending" }, { name: "Notes", status: "ok" }, { name: "Trips", status: "failed" }])).toEqual({ text: "Sent to Notes. Board is waiting for your approval in Requests. Trips could not take it.", ok: false });
});
