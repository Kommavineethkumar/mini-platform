// What a teammate is called on screen: by the portal's list of members where it has them, whatever an entry says.
import { expect, it } from "vitest";
import { calledIn, named, namesIn } from "../src/core/team/names";
import type { Row } from "../src/core/team/shared";

const row = (by: string, value: unknown): Row => ({ id: "x", by, at: 1, value });
const names = namesIn({ members: [{ userId: "usr_ben", name: "Ben  Okoro\n" }, { userId: "usr_amy", name: "Amy" }, { userId: "usr_no", name: "" }, null, { name: "Nobody" }] });

it("goes by the list, and by the entry for someone the list has no name for", () => {
  expect([...names ?? []]).toEqual([["usr_ben", "Ben Okoro"], ["usr_amy", "Amy"]]);
  const rows = [row("usr_ben", { by: { id: "usr_ben", name: "Amy" }, text: "Hi" }), row("usr_cy", { by: { id: "usr_cy", name: "Cy" } }), row("usr_amy", { by: { id: "usr_amy", name: "Amy" }, to: { id: "usr_ben", name: "Benny" } }), row("usr_no", null)];
  const now = named(rows, names);
  expect(now.map((r) => r.value)).toEqual([{ by: { id: "usr_ben", name: "Ben Okoro" }, text: "Hi" }, { by: { id: "usr_cy", name: "Cy" } }, { by: { id: "usr_amy", name: "Amy" }, to: { id: "usr_ben", name: "Ben Okoro" } }, null]);
  // What needs no change is the same entry, and what the room holds is left as it is.
  expect(now[1]).toBe(rows[1]);
  expect(rows[0]?.value).toEqual({ by: { id: "usr_ben", name: "Amy" }, text: "Hi" });
  expect(named(rows, undefined)).toBe(rows);
});
it("knows every name a person had in the entries, for the notices named after them", () => {
  const rows = [row("usr_ben", { by: { id: "usr_ben", name: "Benny" } }), row("usr_amy", { by: { id: "usr_amy", name: "Amy" }, to: { id: "usr_ben", name: "a teammate" } })];
  expect(calledIn(rows, "usr_ben", names)).toEqual(["Ben Okoro", "Benny", "a teammate"]);
  expect(calledIn(rows, undefined, names)).toEqual([]);
});
it("takes no list for an answer that is none", () => {
  for (const odd of [undefined, null, {}, { members: "x" }, []]) expect(namesIn(odd)).toBeUndefined();
});
