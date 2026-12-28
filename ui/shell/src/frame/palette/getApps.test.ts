// Which apps the launcher adds for the words typed, and where they stand.
import { describe, expect, it } from "vitest";
import type { RichEntry } from "../../pages/library/logic";
import type { PaletteItem, PaletteKind } from "../../state/rank";
import type { PaletteGroup } from "./bar";
import { whyHere } from "./barWhy";
import { GET_GROUP_KEY, GETS_MAX, clearlyFound, getItem, gettable, isAsked, placeFound } from "./getApps";

const entry = (key: string, name: string, description = "", more: Partial<RichEntry> = {}): RichEntry =>
  ({ packageId: `dev.mini.${key}`, name, description, version: "1.0.0", kind: "app", source: "local", ...more }) as RichEntry;
const SPENDING = entry("spending", "Spending", "Write down what you spend."), SHARED = entry("sharedcosts", "Shared costs", "Who paid and who owes whom.");
const HABITS = entry("habits", "Habits", "Things you want to do regularly."), CANVAS = entry("canvas", "Canvas", "A shared board."), ISLAND = entry("island", "Island", `${"It shows what is happening in your apps. ".repeat(4)}Opens into a window.`);
const ALL = [CANVAS, HABITS, ISLAND, SHARED, SPENDING];
const names = (q: string) => clearlyFound(ALL, q).map((e) => e.name);

describe("the apps the words are clearly about", () => {
  it("are found by need, by the thing itself first", () => {
    expect(names("expense")).toEqual(["Spending", "Shared costs"]);
    expect(names("split a dinner")).toEqual(["Shared costs"]);
    expect(names("remember my routine")).toEqual(["Habits"]);
  });
  it("wait for three letters, and a few letters are a whole word or begin a name", () => {
    expect(names("sp")).toEqual([]);
    expect(names("gym")).toEqual(["Habits"]);
    expect(names("yoga")).toEqual(["Habits"]);
    expect(names("spe")).toEqual(["Spending"]);
    expect(names("rou")).toEqual([]);
    expect(names("cos")).toEqual([]);
    expect(names("bday")).toEqual([]);
    const trips = entry("trips", "Trips", "A plan for every trip."), cook = entry("cookbook", "Cookbook", "Keep the dishes you cook."), people = entry("keepintouch", "Keep in touch");
    for (const [q, name] of [["tour", "Trips"], ["bake", "Cookbook"], ["bday", "Keep in touch"], ["crm", "Keep in touch"]] as const) expect(clearlyFound([trips, cook, people], q).map((e) => e.name), q).toEqual([name]);
  });
  it("are not found by a word deep in a long description", () => {
    expect(names("window")).toEqual([]);
  });
  it("are a few at most", () => {
    const many = Array.from({ length: 9 }, (_, i) => entry(`x${i}`, `Garden ${i}`));
    expect(clearlyFound(many, "garden")).toHaveLength(GETS_MAX);
  });
});

describe("what can be offered", () => {
  it("is an app a person opens that is not here", () => {
    const pack = entry("dusk", "Dusk", "", { kind: "pack" }), service = entry("svc", "Svc", "", { kind: "service" });
    const blocked = entry("bad", "Bad", "", { blocked: { version: "1.0.0" } });
    expect(gettable([SPENDING, HABITS, { ...CANVAS, installed: true }, pack, service, blocked], (id) => id === HABITS.packageId).map((e) => e.name)).toEqual(["Spending"]);
  });
  it("opens the app in the Library and installs nothing", () => {
    const it = getItem(SPENDING, "expense");
    expect(it).toMatchObject({ id: "get:dev.mini.spending", title: "Get Spending", sub: "Write down what you spend.", data: { route: "library/show/dev.mini.spending", why: "Helps with expenses" } });
  });

  it("says why it is there, and that nothing is added yet", () => {
    expect(whyHere(getItem(SPENDING, "expense"), { query: "expense", groupKey: GET_GROUP_KEY })).toEqual(["Helps with expenses.", expect.stringMatching(/^It is not here yet\./)]);
    expect(whyHere(getItem(SPENDING, "spending"), { query: "spending", groupKey: GET_GROUP_KEY })[0]).toMatch(/in its name/);
  });
});

describe("where they stand", () => {
  const row = (id: string, kind: PaletteKind = "action"): PaletteItem => ({ id, kind, title: id });
  const g = (kind: PaletteKind, ...ids: string[]): PaletteGroup => ({ kind, title: kind, items: ids.map((id) => row(id, kind)) });
  const shape = (gs: PaletteGroup[]) => gs.map((x) => `${x.key ?? x.kind}:${x.items.map((i) => i.id).join(",")}`);
  const get = [row("get:a", "view")];
  it("first when nothing here is about the words, before asking and saving", () => {
    expect(shape(placeFound([g("agent", "ask"), g("web", "w")], [], get))).toEqual([`${GET_GROUP_KEY}:get:a`, "agent:ask", "web:w"]);
    expect(shape(placeFound([], [], get))).toEqual([`${GET_GROUP_KEY}:get:a`]);
  });
  it("before a sign to type, or a switch in Labs, that shares a word", () => {
    expect(shape(placeFound([g("setting", "lab:dates")], [], get))).toEqual([`${GET_GROUP_KEY}:get:a`, "setting:lab:dates"]);
    expect(shape(placeFound([g("view", "symbol:currency"), g("setting", "s")], [], get))).toEqual([`${GET_GROUP_KEY}:get:a`, "view:symbol:currency", "setting:s"]);
  });
  it("after the first thing found here, so Return does what it did", () => {
    expect(shape(placeFound([g("calc", "4"), g("action", "x"), g("setting", "s"), g("verb", "v")], [], get))).toEqual(["calc:4", "action:x", `${GET_GROUP_KEY}:get:a`, "setting:s", "verb:v"]);
  });
  it("an installed app joins the other apps, once", () => {
    const open = [row("app:a", "app"), row("app:b", "app")];
    expect(shape(placeFound([g("app", "app:a"), g("verb", "v")], open, get))).toEqual(["app:app:a,app:b", `${GET_GROUP_KEY}:get:a`, "verb:v"]);
    expect(shape(placeFound([g("verb", "v")], open, []))).toEqual(["app:app:a,app:b", "verb:v"]);
    expect(shape(placeFound([g("action", "x", "y"), g("view", "z"), g("app", "app:c", "app:a"), g("setting", "s")], open, get))).toEqual(["action:x,y", "app:app:c,app:a,app:b", `${GET_GROUP_KEY}:get:a`, "view:z", "setting:s"]);
    const pinned: PaletteGroup[] = [{ ...g("app", "app:a", "app:b"), key: "bar:pinned" }, g("verb", "v")];
    expect(placeFound(pinned, open, [])).toEqual(pinned);
    const same = [g("app", "app:a", "app:b")];
    expect(placeFound(same, open, [])).toEqual(same);
  });
});

describe("a question", () => {
  it("is left to the agent, a few words for an app are not", () => {
    for (const q of ["what can I cook with eggs", "recipe for two?", "How do habits work", "write a note about the trip to my sister"]) expect(isAsked(q), q).toBe(true);
    for (const q of ["split a dinner", "write down expenses", "remember a birthday", "recipe", "where is my receipt"]) expect(isAsked(q), q).toBe(false);
  });
});

describe("an app a teammate shares", () => {
  it("says whose it is before what it is for", () => {
    const desk = { packageId: "local.desk", name: "Request desk", summary: "Keys and rooms.", publisher: "Priya" };
    expect(getItem({ ...desk, source: "portal:acct_1", scopeKind: "workspace" }, "desk").sub).toBe("Shared by Priya · Keys and rooms.");
    expect(getItem({ ...desk, source: "portal:acct_1", scopeKind: "public" }, "desk").sub).toBe("Keys and rooms.");
    expect(getItem(desk, "desk").sub).toBe("Keys and rooms.");
  });
});
