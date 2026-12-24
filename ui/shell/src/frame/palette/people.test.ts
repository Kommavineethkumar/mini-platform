// A teammate who wrote about themselves is one person in the launcher: their row says what they do and opens it, with no second row.
import { expect, it } from "vitest";
import type { FoundPerson, Named } from "../../state/people";
import type { PaletteGroup } from "./bar";
import { personItem, personVerbs, placePeople, type PeopleHave } from "./people";

const leo: FoundPerson = { key: "team:u_leo", id: "u_leo", from: "team", name: "Leo Park", state: "Here now", here: true };
const row = { person: leo, want: "person" as const };
const have = (more: Partial<PeopleHave> = {}): PeopleHave => ({ actions: [], portal: true, standalone: false, now: 0, about: (id) => (id === "u_leo" ? { does: "Designs the app" } : null), ...more });
const about = (h: PeopleHave) => personVerbs(row, null, h).find((v) => v.id === "about");
const listed = (about?: PeopleHave["about"]) => {
  const meant: Named = { ask: { want: "person", name: "leo", what: "" }, people: [{ p: leo, n: 2 }], what: "" };
  const item = personItem(row, null, have());
  const groups = [{ kind: "command", key: "commands", title: "Commands", items: [{ id: "command:starter.mate:u_leo", title: "About Leo Park" }, { id: "command:starter.mate:u_ana", title: "About Leona" }] }] as unknown as PaletteGroup[];
  return placePeople(groups, meant, item ? [item] : [], null, "leo", 0, about).flatMap((g) => g.items.map((i) => i.id));
};

it("says what they do on their own row, and opens what they wrote from there", () => {
  expect(personItem(row, null, have())?.sub).toBe("Here now · Designs the app");
  expect(about(have())).toMatchObject({ title: "About Leo", does: { do: "about", id: "u_leo" } });
});
it("offers nothing to read where they wrote nothing, or in the floating launcher, which cannot open it", () => {
  expect(about(have({ about: () => null }))).toBeUndefined();
  expect(about(have({ standalone: true }))).toBeUndefined();
});
it("lists their own “About …” once, and leaves other people's, and theirs where the row cannot open it", () => {
  expect(listed(have().about)).not.toContain("command:starter.mate:u_leo");
  expect(listed(have().about)).toContain("command:starter.mate:u_ana");
  expect(listed()).toContain("command:starter.mate:u_leo");
});
