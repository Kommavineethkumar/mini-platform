import { describe, expect, it } from "vitest";
import type { CollabScope } from "@mini/types";
import type { MadeField } from "@mini/sdk/madeRecords";
import { addForm, addInput, begun, mayHavePlaces, placeKey, placesOf, isAddRow, rowKept, twinOf, whereLine, type AddPlace, type Sharing } from "./addPlacesModel";
import type { SharedTable } from "./madeRecords";

const f = (name: string, type: MadeField["type"] = "text", more: Partial<MadeField> = {}): MadeField => ({ name, words: name, type, ...more });
const table = (app: string, name: string, fields: MadeField[], more: Partial<SharedTable> = {}): SharedTable => ({ appId: `local.${app.toLowerCase()}`, app, team: app.toLowerCase(), table: name, one: name.slice(0, -1), many: name, title: fields[0]?.name ?? "", list: `${app}.${name}.list.v1`, fields, ...more });
const scope = (canWrite = true, self = true) => ({ capabilities: { canWrite }, ...(self ? { self: { id: "u", name: "Asha" } } : {}) }) as unknown as CollabScope;
const says = (o: Record<string, Sharing>) => new Map(Object.entries(o).map(([k, v]) => [`local.${k}`, v]));
const LOANS = table("Gear", "loans", [f("item"), f("borrower"), f("notes", "long")], { required: ["borrower"] }), DESKS = table("Desk", "desks", [f("name")]);
const BUILT_IN: SharedTable = { ...LOANS, appId: "dev.mini.notes" };

describe("where a person can add something", () => {
  it("takes made apps alone, in the order of their names", () => {
    const r = placesOf([LOANS, DESKS, BUILT_IN], says({ gear: { on: true, may: true }, desk: { on: true, may: true } }), scope());
    expect(r.places.map((p) => p.table.app)).toEqual(["Desk", "Gear"]);
    expect(r.missed).toBe(false);
  });
  it("leaves out what is closed to them or not theirs to add to, and never says a team's list is their own", () => {
    for (const [s, may] of [[scope(false), true], [scope(true, false), true], [scope(), false], [null, true]] as const) {
      const r = placesOf([LOANS], says({ gear: { on: true, may } }), s, false);
      expect(r.places).toEqual([]);
      expect(r.kept.has(placeKey("local.gear", "loans"))).toBe(true);
    }
    expect(placesOf([LOANS], says({ gear: null }), scope())).toMatchObject({ places: [], missed: false });
  });
  it("offers nothing of an app it could not ask about, and says that one is missing", () => {
    expect(placesOf([LOANS, DESKS], says({ desk: { on: false, may: true } }), scope())).toMatchObject({ places: [{ home: "own" }], missed: true });
  });
  it("knows an app's own row for a list that is not the person's to add to", () => {
    const { kept } = placesOf([LOANS, DESKS], says({ gear: { on: true, may: false }, desk: { on: true, may: true } }), scope());
    expect(["launch:local.gear/add-loans", "typed:launch:local.gear/add-loans", "launch:local.gear/find-loans", "launch:local.desk/add-desks", "action:gear.loans.add.v1"].map((r) => rowKept(kept, r))).toEqual([true, true, false, false, false]);
    expect(isAddRow("launch:dev.mini.teamboard/add")).toBe(false);
  });
  it("asks nobody in a personal workspace, or about an app that shares nothing", () => {
    expect(placesOf([LOANS], new Map(), null).places[0]?.home).toBe("own");
    const own = table("Books", "books", [f("title")]); own.team = undefined as never;
    expect(placesOf([own], new Map(), scope(false)).places[0]?.home).toBe("own");
    expect(mayHavePlaces([own], scope(false))).toBe(true); expect(mayHavePlaces([LOANS], scope(false))).toBe(false); expect(mayHavePlaces([LOANS], null)).toBe(true);
    expect(mayHavePlaces([BUILT_IN], scope())).toBe(false);
  });
  it("leaves out a list that only the app's own page can fill", () => {
    const t = table("Gear", "checks", [f("what", "text", { fixed: true })]);
    expect(placesOf([t], says({ gear: { on: true, may: true } }), scope()).places).toEqual([]); expect(mayHavePlaces([t], scope())).toBe(false);
  });
  it("says the app and who sees it", () => {
    const [team] = placesOf([LOANS], says({ gear: { on: true, may: true } }), scope()).places, [own] = placesOf([LOANS], new Map(), null).places;
    expect(team && whereLine(team, "Studio")).toBe("In Gear, shared with Studio"); expect(own && whereLine(own, "Home")).toBe("In Gear, only you see it");
    expect(team && whereLine(team, undefined)).toBe("In Gear, shared with your workspace");
  });
});

describe("the form", () => {
  const place: AddPlace = { home: "own", table: LOANS, all: [LOANS] };
  it("asks for every field a record needs, each once, and for all of them when wanted", () => {
    const all = addForm(place, true);
    expect(all.form.asks.map((a) => [a.id, a.label])).toEqual([["item", "Item"], ["borrower", "Borrower"], ["notes", "Notes"]]);
    expect(addForm(place, false).form.asks.filter((a) => a.need).map((a) => a.id)).toEqual(["item", "borrower"]);
  });
  it("begins with the name that was typed, and leaves out what is empty", () => {
    expect(begun(place, "  Projector ", new Date())).toEqual({ item: "Projector" }); expect(begun(place, " ", new Date())).toEqual({});
    const desk = table("Desk", "asks", [f("what"), f("state", "choice", { options: ["New", "Done"] }), f("kind", "choice", { options: ["A", "B"] })], { required: ["kind"] });
    expect(begun({ home: "own", table: desk, all: [desk] }, "Key", new Date())).toEqual({ what: "Key", state: "New" });
    expect(addInput(addForm(place, true).form, { item: "Projector", borrower: "Sam", notes: "" }, "Asha")).toEqual({ item: "Projector", borrower: "Sam" });
  });
});

describe("what the app says of its fields", () => {
  const f = (name: string, type: MadeField["type"], more: Partial<MadeField> = {}): MadeField => ({ name, words: name.replace(/([A-Z])/g, " $1").toLowerCase(), type, ...more });
  const t: SharedTable = {
    appId: "local.a", app: "A", team: "k3y1k3y1", table: "items", one: "item", many: "items", title: "name", list: "a.items.list.v1",
    fields: [f("name", "text"), f("code", "text", { unique: true }), f("rating", "number"), f("hours", "number"), f("startDate", "date"), f("endDate", "date"), f("at", "datetime"), f("paid", "yesno"), f("sent", "yesno")],
    says: {
      code: { checks: [{ op: ">=", to: { number: 3 }, length: true }, { op: "<=", to: { number: 20 }, length: true }] }, rating: { checks: [{ op: ">=", to: { number: 1 } }, { op: "<=", to: { number: 5 } }] },
      hours: { checks: [{ op: ">", to: { number: 0 } }], start: 2 }, startDate: { checks: [{ op: ">=", to: { now: true } }], start: "today" }, endDate: { checks: [{ op: ">=", to: { field: "startDate" } }], start: "in 30 days" },
      at: { checks: [{ op: "<", to: { now: true } }] }, paid: { start: true }, sent: { start: false },
    },
  };
  const p: AddPlace = { home: "team", table: t, all: [t] };
  it("says what fits beside the name of a field", () => {
    expect(addForm(p, true).form.asks.map((a) => a.label)).toEqual(["Name", "Code, 3 to 20 characters", "Rating, 1 to 5", "Hours, more than 0", "Start date, today or later", "End date, start date or later", "At, before now", "Paid", "Sent"]);
  });
  it("begins with what the app starts a record with", () => {
    expect(begun(p, "Lamp", new Date(2027, 2, 9, 14, 30))).toEqual({ name: "Lamp", hours: "2", startDate: "2027-03-09", endDate: "2027-04-08", paid: "yes" });
  });
  it("finds the record that has the same, however it is written", () => {
    expect(twinOf(t, { code: "ab-1" }, [{ name: "Lamp", code: " AB-1 " }])).toBe("There is already an item with the code “ab-1”: Lamp.");
    expect(twinOf(t, { code: "" }, [{ name: "Lamp", code: "" }])).toBeNull();
    expect(twinOf(t, { code: "ab-2" }, [null, { name: "Lamp", code: "ab-1" }])).toBeNull();
  });
});
