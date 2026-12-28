// A record of an app the team made, on a card (cardRecord.ts): what the card keeps, which is never what the record says.
import { itemLink } from "@mini/types/itemLink";
import type { RecordCard } from "@mini/types/recordCard";
import { expect, it } from "vitest";
import { unseenCards } from "../src/arrivals";
import { emptyWords, failedWords, fromApp, readRecords } from "../src/bringSources";
import { pastedRecord, readCardRecord, recordCard, recordsOn, recordWords, wordsUntouched } from "../src/cardRecord";
import { copiesOf } from "../src/copyCards";
import { boardOf, itemProblem, keepViews, type Card } from "../src/model";
import { remixCards } from "../src/remix";

const BY = { id: "u_ana", name: "Ana" }, REC = { app: "team.leads", key: "record:lead:a", name: "Leads" };
const FOUND: RecordCard = { app: "team.leads", key: "record:lead:a", appName: "Leads", title: "Acme Ltd", kind: "Lead", dates: [{ label: "Call", day: "2027-01-05" }], status: { field: "stage", value: "New", label: "New", done: false, choices: [] } };
const card = (o: Partial<Card> = {}): Card => ({ t: "card", text: "A record in Leads", lane: "ideas", by: BY, at: 1, record: REC, ...o });

it("keeps which record it is and what its app is called, and nothing the record says", () => {
  const [found] = readRecords({ records: [FOUND], missed: false }, Date.parse("2026-12-29T10:00")).found;
  expect(found?.card).toEqual({ text: "A record in Leads", record: REC });
  expect(JSON.stringify(found?.card)).not.toMatch(/Acme|New|Call/);
  expect(found).toMatchObject({ name: "Acme Ltd", key: "record team.leads record:lead:a" });
  expect(found?.detail).toMatch(/^Lead · Call .+ · New · Leads$/);
});
it("reads what a card was given strictly, and lets a card stand whose record cannot be read", () => {
  expect(readCardRecord(REC)).toEqual(REC);
  expect(readCardRecord({ ...REC, name: undefined, title: "Acme" })).toEqual({ ...REC, name: "Leads" });
  for (const bad of [null, "x", { app: "team.leads", key: "task:1" }, { app: "no", key: REC.key }, { key: REC.key }]) {
    expect(readCardRecord(bad)).toBeNull();
    expect(itemProblem({ ...card(), record: bad as never })).toBeNull();
  }
  expect(recordsOn([{ value: card() }, { value: card() }, { value: card({ record: undefined }) }, { value: { t: "vote" } }])).toEqual([REC]);
});
it("knows words somebody wrote from its own", () => {
  expect(wordsUntouched(recordWords(REC), REC)).toBe(true);
  expect(wordsUntouched("Ask them about March", REC)).toBe(false);
});
it("makes the card of a link to a record of this workspace, and of no other words", () => {
  const link = (o: object) => itemLink({ app: REC.app, key: REC.key, ...o }) ?? "";
  expect(pastedRecord(link({ workspace: "ws_1" }), "acc/ws_1")).toEqual(recordCard(FOUND));
  const made = itemLink({ app: "com.acme.request-desk-0a1b2c", key: REC.key, workspace: "ws_1" }) ?? "";
  expect(pastedRecord(made, "ws_1")?.text).toBe("A record in Request desk");
  for (const other of [link({ workspace: "ws_2" }), link({}), `See ${link({ workspace: "ws_1" })}`, itemLink({ app: REC.app, key: "task:1", workspace: "ws_1" }) ?? "", "Acme"]) expect(pastedRecord(other, "ws_1")).toBeNull();
  expect(pastedRecord(link({ workspace: "ws_1" }), undefined)).toBeNull();
});
it("is not added twice, whatever its card says now", () => {
  const again = [recordCard(FOUND), recordCard({ ...FOUND, key: "record:lead:b" })];
  expect(unseenCards(again, [{ text: "Ask them about March", source: null, record: REC }])).toEqual([again[1]]);
});
it("goes along with a copy in the workspace, and a card whose record came is drawn again", () => {
  const entries = [{ id: "c1", value: card() }], views = boardOf(entries, "brainstorm", BY.id).lanes.flatMap((l) => l.cards);
  expect(copiesOf(views, "brainstorm", BY, 5)[0]?.card.record).toEqual(REC);
  expect(remixCards(views, "brainstorm", "brainstorm", () => "n")[0]?.card.record).toEqual(REC);
  const was = boardOf([{ id: "c1", value: card({ record: undefined }) }], "brainstorm", BY.id), now = keepViews(was, boardOf(entries, "brainstorm", BY.id));
  expect(now.lanes.flatMap((l) => l.cards)[0]?.card.record).toEqual(REC);
});
it("names the one app they came from, and says when there are none or no answer", () => {
  expect(fromApp([recordCard(FOUND), recordCard({ ...FOUND, key: "record:lead:b" })])).toBe("Leads");
  expect(fromApp([recordCard(FOUND), { source: { app: "dev.mini.notes" } }])).toBe("");
  expect([emptyWords("records", "workspace", false), failedWords("")]).toEqual(["No records in the apps your team made yet.", "The records could not be read."]);
});
