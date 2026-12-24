import { expect, it } from "vitest";
import { askBackBody, giveBackBody, handoverBody, takeBody } from "@mini/briefs/handover";
import { standing } from "../src/handing";
import type { Comment, Task } from "../src/core";

let at = 0;
const say = (author: string, body: string, from?: string): Comment => ({ id: `c${++at}`, taskId: "t", author: { id: author, name: author }, via: null, body, createdAt: at, ...(from ? { from: from as never } : {}) });
const held = (holder: string | null, by: string | null) => ({ id: "t", assignee: holder ? `user:${holder}` : null, assigneeLabel: holder, assignedBy: by ? (by.includes(":") ? by : `user:${by}`) : null }) as unknown as Task;
const gave = () => say("asha", handoverBody("ben", { stands: "Half done", next: "Pick images" }));

it("waits for the receiver, and is taken once they say so", () => {
  const g = gave();
  expect(standing(held("ben", "asha"), [g])).toMatchObject({ answer: "waiting", giver: "asha", to: "ben", handover: { stands: "Half done", next: "Pick images" } });
  expect(standing(held("ben", "asha"), [g, say("ben", takeBody("asha"))])).toMatchObject({ answer: "taken", giver: "asha" });
});
it("says why it came back, until somebody else assigns it", () => {
  const rows = [gave(), say("ben", giveBackBody("asha", "Away until Monday"))];
  expect(standing(held("asha", "ben"), rows)).toMatchObject({ answer: "returned", giver: "asha", to: "ben", why: "Away until Monday" });
  expect(standing(held("cy", "asha"), rows)).toEqual({ answer: "waiting", giver: "asha", to: "cy" });
});
it("does not show old lines for a task that was given again without a note", () => {
  const rows = [gave(), say("ben", giveBackBody("asha"))];
  expect(standing(held("ben", "asha"), rows)).toEqual({ answer: "waiting", giver: "asha", to: "ben" });
  const before = [gave(), say("ben", takeBody("asha"))];
  expect(standing(held("ben", "dana"), before)).toEqual({ answer: "waiting", giver: "dana", to: "ben" });
  expect(standing(held("ben", "dana"), [...before, say("ben", takeBody("dana"))])).toMatchObject({ answer: "taken", giver: "dana" });
});
it("asks the holder of a task that was only assigned, and nobody about their own, a bot's or an unassigned one", () => {
  expect(standing(held("ben", "asha"), [])).toEqual({ answer: "waiting", giver: "asha", to: "ben" });
  expect(standing(held("ben", "ben"), [])).toBeUndefined();
  expect(standing(held("ben", null), [])).toBeUndefined();
  expect(standing(held("ben", "bot:asha/lead"), [])).toBeUndefined();
  expect(standing(held(null, null), [gave()])).toBeUndefined();
});
it("never takes a bot's word for a person's", () => {
  expect(standing(held("ben", "asha"), [gave(), say("ben", takeBody("asha"), "bot:ben/helper")])).toMatchObject({ answer: "waiting" });
});
it("knows that the giver asked for it back, until the holder says that they still have it", () => {
  const rows = [gave(), say("ben", takeBody("asha")), say("asha", askBackBody("ben"))];
  expect(standing(held("ben", "asha"), rows)).toMatchObject({ answer: "taken", wantedBack: true });
  expect(standing(held("ben", "asha"), [...rows, say("ben", takeBody("asha"))])).not.toHaveProperty("wantedBack");
  expect(standing(held("ben", "asha"), [...rows, say("cy", askBackBody("ben")), say("ben", takeBody("asha"))])).not.toHaveProperty("wantedBack");
  expect(standing(held("asha", "ben"), [...rows, say("ben", giveBackBody("asha"))])).toMatchObject({ answer: "returned" });
});
it("tells other words of the holder from an answer, and from silence", () => {
  const rows = [gave(), say("cy", "Looks good")];
  expect(standing(held("ben", "asha"), rows)).not.toHaveProperty("replied");
  expect(standing(held("ben", "asha"), [...rows, say("ben", "Which printer?")])).toMatchObject({ answer: "waiting", replied: true });
});
