// The team's shared things as a message.
import { expect, it } from "vitest";
import { type Entry, rowsOf, type Value } from "../src/equipment";
import { teamListText } from "../src/teamList";

const TODAY = "2026-12-24", asha = { id: "u1", name: "Asha" }, ben = { id: "u2", name: "Ben" };
let seq = 0;
const at = (id: string, value: Value): Entry => ({ id, value, seq: ++seq, by: "u1", at: 0 });
const list = (entries: Entry[], me = "u1") => teamListText("Studio", rowsOf(entries, me, TODAY), TODAY);
const all = [
  at("i:t", { kind: "item", name: "Tripod", place: "Studio cupboard", owner: ben, holder: { ...asha, since: "2026-12-20", back: "2026-12-28" } }),
  at("i:c", { kind: "item", name: "Camera", place: "studio cupboard", owner: asha, fault: { ...ben, on: "2026-12-03", note: "The shutter sticks" } }),
  at("i:a", { kind: "item", name: "Adapter", owner: ben }),
  at("i:p", { kind: "item", name: "Projector", place: "Cellar", owner: asha, next: [{ ...ben, from: "2026-12-27", to: "2026-12-28" }] }),
  at("i:l", { kind: "item", name: "Lamp", place: "Cellar", owner: asha }), at("s:l", { kind: "seen", ...ben, on: "2026-12-22", not: true }),
];

// A place written in two ways is one, by the way its first thing says it.
it("goes place by place, and calls everyone by their name, whoever copies it", () => {
  expect(list(all)).toBe([
    "What Studio shares, 24 December 2026", "", "5 things, 1 in use.", "",
    "Cellar", "Lamp: Not found by Ben, 22 Dec. Asha looks after it.", "Projector: Free until 27 Dec, then booked by Ben. Asha looks after it.", "",
    "studio cupboard", "Camera: Does not work (Ben, 3 Dec: The shutter sticks). Asha looks after it.", "Tripod: Asha has it since 20 Dec, back by 28 Dec. Ben looks after it.", "",
    "No place written down", "Adapter: Free. Ben looks after it.",
  ].join("\n"));
  expect(list(all, "u2")).toBe(list(all));
});
it("keeps what somebody wrote as it is, also where it looks like a pattern", () => {
  expect(list([at("i:c", { kind: "item", name: "Camera", owner: asha, fault: { ...ben, on: TODAY, note: "Costs $& to $1" } })])).toContain("Does not work (Ben, today: Costs $& to $1).");
});
