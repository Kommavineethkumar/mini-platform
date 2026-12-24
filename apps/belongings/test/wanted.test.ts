// What somebody looks for: who sees it, when it is answered, and when it is over.
import { expect, it } from "vitest";
import { entryProblem, type Entry, handTo, type Item, leftOver, rowsOf } from "../src/equipment";
import { newsOf } from "../src/news";
import { answeredFor, type Want, wantsFor, wantsOf, wantText } from "../src/wanted";

const DAY = "2026-12-24";
const asha = { id: "u1", name: "Asha", manages: false }, ben = { id: "u2", name: "Ben", manages: false }, cleo = { id: "u3", name: "Cleo", manages: true };
const by = ({ id, name }: typeof asha) => ({ id, name });
let seq = 0;
const at = (id: string, value: Entry["value"], who = "u1"): Entry => ({ id, value, seq: ++seq, by: who, at: seq });
const want = (o: Partial<Want> = {}): Want => ({ kind: "want", ...by(asha), what: "Label printer", on: DAY, by: "2026-12-31", ...o });
const have = { ...by(ben), thing: "9" }, printer: Item = { kind: "item", name: "Brother P900", owner: by(ben) };
const seen = (entries: Entry[], me = asha, today = DAY) => wantsOf(entries, rowsOf(entries, me.id, today), me.id, today);

it("takes only what the app writes", () => {
  for (const v of [want(), want({ have })]) expect(entryProblem("w:1", v)).toBeNull();
  const bad: [string, unknown][] = [["w:", want()], ["w:1~2", want()], ["w:1", want({ what: "" })], ["w:1", want({ what: "a".repeat(500) })], ["w:1", want({ by: "soon" })], ["w:1", { ...want(), more: 1 }], ["w:1", want({ id: "" })],
    ["w:1", want({ have: { ...have, thing: "" } })], ["w:1", want({ have: { ...have, more: 1 } as Want["have"] })], ["i:1", want()], ["w:1", printer]];
  for (const [id, v] of bad) expect(entryProblem(id, v), JSON.stringify([id, v])).not.toBeNull();
});
it("lists one's own first, then the soonest, and nothing past its day or asked in somebody else's name", () => {
  const all = [at("w:1", want({ ...by(ben), what: "Tent", by: "2027-01-05" }), "u2"), at("w:2", want({ ...by(cleo), what: "Lamp", by: "2026-12-25" }), "u3"), at("w:3", want({ by: "2027-02-01" })), at("w:4", want({ by: "2026-12-23" })), at("w:5", want({ ...by(ben), what: "Fake" }), "u3")];
  expect(seen(all).map((w) => w.want.what)).toEqual(["Label printer", "Lamp", "Tent"]);
});
it("is answered for as long as that thing is shared, and open again after", () => {
  const asked = at("w:1", want({ have }), "u2"), thing = at("i:9", printer, "u2");
  const [open] = seen([asked]), [got] = seen([asked, thing]);
  expect([open?.got, got?.got?.item.name]).toEqual([undefined, "Brother P900"]);
  expect([wantsFor([got as never], asha, true).length, wantsFor([got as never], cleo, true).length, wantsFor([open as never], cleo, true).length, wantsFor([open as never], cleo, false).length]).toEqual([1, 0, 1, 0]);
  expect([answeredFor(seen([asked, thing]), asha).length, answeredFor(seen([asked, thing]), ben).length, answeredFor(seen([asked]), asha).length]).toEqual([1, 0, 0]);
});
it("is cleared away by whoever asked, once they have it or its day has passed everywhere", () => {
  const asked = at("w:1", want({ have }), "u2"), free = at("i:9", printer, "u2"), taken = at("i:9", handTo(printer, asha, DAY)), old = at("w:2", want({ by: "2026-12-22" })), yesterday = at("w:3", want({ by: "2026-12-23" }));
  expect([leftOver([asked, free], "u1", DAY), leftOver([asked, taken], "u1", DAY), leftOver([asked, taken], "u2", DAY), leftOver([old, yesterday], "u1", DAY), leftOver([old], "u2", DAY)]).toEqual([[], [asked], [], [old], []]);
});
it("says who needs it, who has one, and who has that one just now", () => {
  const asked = at("w:1", want({ have }), "u2"), out = at("i:9", handTo(printer, cleo, DAY)), text = (entries: Entry[], me = asha, today = DAY) => seen(entries, me, today).map((w) => wantText(w, me, today))[0];
  expect([text([asked]), text([asked], ben), text([asked], ben, "2026-12-31"), text([asked, at("i:9", printer, "u2")]), text([asked, out])])
    .toEqual(["You asked the team. Needed by 31 Dec", "Asha needs it by 31 Dec", "Asha needs it by today", "Ben has one: Brother P900", "Ben has one: Brother P900. Cleo has it just now"]);
});
it("tells everyone else once that it is looked for, and only the one who asked that there is one", () => {
  const asked = at("w:1", want()), answered = at("w:1", want({ have }), "u2"), thing = at("i:9", printer, "u2"), news = (was: Entry[], is: Entry[]) => [asha, ben, cleo].map((me) => newsOf(was, is, me, DAY));
  expect(news([], [asked])).toEqual([[], ...[ben, cleo].map(() => [{ key: "w:1", text: "Asha asks who has this: Label printer" }])]);
  expect(news([asked, thing], [answered, thing])).toEqual([[{ key: "i:9", text: "Ben has one: Brother P900" }], [], []]);
  expect(news([answered, thing], [answered, thing])).toEqual([[], [], []]);
  // Ben took his back: the question is open again, and nobody hears it twice.
  expect(news([answered, thing], [answered])).toEqual([[], [], []]);
});
