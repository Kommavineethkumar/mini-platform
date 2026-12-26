// @vitest-environment happy-dom
// "Points to start from" (pointSets.ts, StartFrom.tsx; Labs, labsPointSets).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { asha, ben, button, lab, me, press, root, row, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { SETS_KEY, SETS_MAX, isKept, keepSet, linesNew, readSets, startsFor } from "../src/pointSets";
import { pointId } from "../src/talk";

describe("sets of points", () => {
  it("reads only what is whole, the newest first", () => {
    expect(readSets(null)).toEqual([]);
    expect(readSets({ v: 1, sets: [{ id: "a", name: " Weekly ", lines: ["One", "One", 3, " "], at: 1 }, { id: "b", name: "Retro", lines: ["Two"], at: 2 }, { id: "b", name: "Again", lines: ["x"], at: 3 }, { id: "c", name: "Empty", lines: [], at: 4 }, null] }))
      .toEqual([{ id: "b", name: "Retro", lines: ["Two"], at: 2 }, { id: "a", name: "Weekly", lines: ["One"], at: 1 }]);
  });
  it("replaces one of the same name, and lets the oldest go when full", () => {
    const full = Array.from({ length: SETS_MAX }, (_, i) => ({ id: `s${i}`, name: `Set ${i}`, lines: ["x"], at: SETS_MAX - i }));
    const same = keepSet(full, "set 3", ["y"], 100, "new");
    expect(same?.made.id).toBe("s3");
    expect(same?.was?.lines).toEqual(["x"]);
    expect(same?.sets).toHaveLength(SETS_MAX);
    const more = keepSet(full, "Other", ["y"], 100, "new");
    expect(more?.sets[0]?.id).toBe("new");
    expect(more?.sets.some((s) => s.id === `s${SETS_MAX - 1}`)).toBe(false);
    expect(keepSet(full, "Other", [" "], 100, "new")).toBeNull();
    expect(isKept(more?.sets ?? [], ["y"])).toBe(true);
  });
  it("offers one for two people, and leaves out what is there", () => {
    expect(startsFor("meeting", 2).map((s) => s.name)).toEqual(["For the two of you", "For a meeting"]);
    expect(startsFor("review", 2).map((s) => s.name)).toEqual(["For a review"]);
    expect(linesNew(["What works", "New"], [" what  works "])).toEqual(["New"]);
  });
});

describe("in an event", () => {
  const on = (h: number) => new Date(2024, 1, 7, h).getTime();
  const point = (n: number, text: string) => ({ id: pointId(`00000000-0000-0000-0000-00000000000${n}`, me.id), seq: n, by: me.id, value: { text, event: "a", start: on(14), of: on(14), at: n, name: "Vin" } });
  const box = () => document.querySelector<HTMLTextAreaElement>(".talk-add textarea");
  const item = (words: string) => [...document.querySelectorAll<HTMLElement>("[role^=menuitem]")].find((m) => m.textContent?.includes(words));
  const pick = async (words: string) => { await act(async () => item(words)?.click()); await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
  const open = async () => {
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(document.querySelector('[aria-label*="Review"]')).toBeTruthy());
    await act(async () => { [...document.querySelectorAll<HTMLElement>("button, [role=button]")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").includes("Review"))?.click(); });
    await vi.waitFor(() => expect(document.querySelector(".talk")).toBeTruthy());
  };
  beforeEach(() => {
    setUp(on(9));
    lab.settings = { labsPointSets: true };
    lab.shared.rows = [row("a", { title: "Review", kind: "review", host: me, attendees: [asha, ben], start: on(14), end: on(15) })];
  });
  afterEach(() => tearDown());

  it("fills the box and writes nothing until the person adds it", async () => {
    await open();
    await press("Start from…");
    await pick("For a review");
    expect(box()?.value.split("\n")).toEqual(startsFor("review", 3)[0]?.lines);
    expect(lab.talk.rows).toHaveLength(0);
  });

  it("keeps the points as a set, starts from it, and forgets it with a way back", async () => {
    lab.talk.rows = [point(1, "Date"), point(2, "Budget")];
    await open();
    await vi.waitFor(() => expect(button("Start from…")).toBeTruthy());
    await press("Start from…");
    await pick("Keep these points for another meeting");
    expect(readSets(lab.kv.get(SETS_KEY))[0]).toMatchObject({ name: "Review", lines: ["Date", "Budget"] });
    await press("Start from…");
    expect(item("Keep these points")).toBeUndefined();
    await pick("DateBudget".slice(0, 4));
    expect(document.querySelector(".talk-said")?.textContent).toContain("here already");
    await press("Start from…");
    await pick("Forget a set…");
    await pick("Forget “Review”");
    expect(readSets(lab.kv.get(SETS_KEY))).toEqual([]);
    await press("Undo");
    await vi.waitFor(() => expect(readSets(lab.kv.get(SETS_KEY))).toHaveLength(1));
  });

  it("a set a newer Schedule kept stays when another is kept, and sets that cannot be read at all are not written over", async () => {
    lab.talk.rows = [point(1, "Date"), point(2, "Budget")];
    const newer = { id: "n1", name: "Hiring", blocks: [["Why now", 5]], at: 3 };
    lab.kv.set(SETS_KEY, { v: 1, sets: [newer] });
    await open();
    await vi.waitFor(() => expect(button("Start from…")).toBeTruthy());
    await press("Start from…");
    await pick("Keep these points for another meeting");
    expect(lab.kv.get(SETS_KEY)).toMatchObject({ v: 1, sets: [{ name: "Review" }, newer] });
    const whole = { v: 2, byKind: { review: [newer] } };
    lab.kv.set(SETS_KEY, whole);
    lab.talk.rows = [point(1, "Date"), point(2, "Budget"), point(3, "Risks")];
    await act(async () => render(null, root));
    await open();
    await press("Start from…");
    await pick("Keep these points for another meeting");
    expect(lab.kv.get(SETS_KEY)).toEqual(whole);
    expect(document.body.textContent).toContain("Your sets of points could not be read. Nothing was changed");
  });

  it("is not there with the switch off", async () => {
    lab.settings = {};
    await open();
    expect(button("Start from…")).toBeFalsy();
  });
});
