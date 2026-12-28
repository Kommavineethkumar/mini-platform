// @vitest-environment happy-dom
// The order a team gives its records by hand, and the ones it pins (core/app/hand.ts): what is kept in each record, two people who move
// at once, and what a person does in a list of a made app: drag, press, keys, Undo.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HAND_AT, HAND_PIN, type Hand, handKeeper } from "../src/core/app/hand";
import { blocksFor } from "../src/core/app/kit";
import type { AppRecord } from "../src/core/app/records";

type Rows = Map<string, AppRecord>;
/** One person's copy of the table. `out`: what they wrote that the others have not got yet. */
function person(rows: Rows, o: { may?: (id: string) => boolean; who?: string } = {}) {
  const out: AppRecord[] = [];
  let told = () => {};
  const hand = handKeeper({
    rows: () => [...rows.values()],
    one: (_t, id) => rows.get(id),
    may: (_t, id) => o.may?.(id) ?? true,
    who: () => o.who ?? "",
    put: (_t, next) => { rows.set(next.id, next); out.push(next); told(); },
  })("jobs");
  return { rows, hand, out, onChange: (f: () => void) => { told = f; } };
}
const jobs = (n = 5): Rows => new Map(Array.from({ length: n }, (_, i) => [`j${i + 1}`, { id: `j${i + 1}`, name: `Job ${i + 1}`, createdAt: 1_760_000_000_000 - i * 1000, updatedAt: 1 } as AppRecord]));
const order = (rows: Rows, hand: Hand) => [...rows.keys()].sort((a, b) => (hand.key(a) < hand.key(b) ? -1 : hand.key(a) > hand.key(b) ? 1 : a < b ? -1 : 1)).join(" ");
const give = (from: ReturnType<typeof person>, to: ReturnType<typeof person>) => { for (const r of from.out.splice(0)) to.rows.set(r.id, { ...r }); };

describe("the order kept in the records", () => {
  it("is newest first until somebody moves one, which writes that record alone", () => {
    const p = person(jobs());
    expect([order(p.rows, p.hand), p.hand.any()]).toEqual(["j1 j2 j3 j4 j5", false]);
    p.hand.move("j5", "j1", "j2");
    expect([order(p.rows, p.hand), p.hand.any(), p.out.map((r) => r.id)]).toEqual(["j1 j5 j2 j3 j4", true, ["j5"]]);
    p.hand.move("j4", null, "j1");
    p.hand.move("j1", "j3", null);
    expect(order(p.rows, p.hand)).toBe("j4 j5 j2 j3 j1");
    // The record says nothing else than before: not even when it was changed, so no list by date moves with it.
    expect(p.rows.get("j5")).toEqual({ id: "j5", name: "Job 5", createdAt: 1_760_000_000_000 - 4000, updatedAt: 1, [HAND_AT]: expect.any(String) });
  });

  it("puts a new record on top of those nobody moved, and under what was moved to the top", () => {
    const p = person(jobs());
    p.hand.move("j3", null, "j1");
    p.rows.set("new", { id: "new", createdAt: 1_760_000_500_000, updatedAt: 1 } as AppRecord);
    expect(order(p.rows, p.hand)).toBe("j3 new j1 j2 j4 j5");
  });

  it("always finds room between two, for thousands of moves, without long texts", () => {
    const p = person(jobs(8));
    let want = [...p.rows.keys()], seed = 7;
    const next = (n: number) => { seed = (seed * 16807) % 2147483647; return seed % n; };
    for (let i = 0; i < 3000; i++) {
      const id = want[next(8)] as string, left = want.filter((x) => x !== id), at = next(8);
      p.hand.move(id, left[at - 1] ?? null, left[at] ?? null);
      want = [...left.slice(0, at), id, ...left.slice(at)];
      if (i % 50 === 0) expect(order(p.rows, p.hand)).toBe(want.join(" "));
    }
    expect(order(p.rows, p.hand)).toBe(want.join(" "));
    expect(Math.max(...[...p.rows.keys()].map((id) => p.hand.key(id).length))).toBeLessThan(120);
    // Always to the very top, and always just under the first.
    for (let i = 0; i < 400; i++) p.hand.move(`j${(i % 7) + 2}`, i % 2 ? "j1" : null, i % 2 ? null : (order(p.rows, p.hand).split(" ")[0] as string));
    expect(Math.max(...[...p.rows.keys()].map((id) => p.hand.key(id).length))).toBeLessThan(400);
  });

  it("keeps what two people do at once, for different records, in either order of arrival", () => {
    const asha = person(jobs()), ben = person(jobs());
    asha.hand.move("j5", null, "j1");
    ben.hand.move("j4", "j1", "j2");
    ben.hand.pin("j2", true);
    give(asha, ben);
    give(ben, asha);
    expect(order(asha.rows, asha.hand)).toBe("j5 j1 j4 j2 j3");
    expect(order(ben.rows, ben.hand)).toBe(order(asha.rows, asha.hand));
    expect([asha.hand.pinned("j2"), ben.hand.pinned("j2")]).toEqual([true, true]);
    // Both to the same place: one after the other, the same for both, and there is still room between them.
    asha.hand.move("j3", null, "j5");
    ben.hand.move("j2", null, "j5");
    give(asha, ben);
    give(ben, asha);
    const both = order(asha.rows, asha.hand).split(" ");
    expect(order(ben.rows, ben.hand).split(" ")).toEqual(both);
    expect(both.slice(0, 2).sort()).toEqual(["j2", "j3"]);
    asha.hand.move("j1", both[0] as string, both[1] as string);
    expect(order(asha.rows, asha.hand).split(" ").slice(0, 3)).toEqual([both[0], "j1", both[1]]);
  });

  it("goes back with Undo to before the first of several steps, and leaves what somebody else moved since", () => {
    const p = person(jobs());
    const first = p.hand.move("j5", "j3", "j4"), second = p.hand.move("j5", "j2", "j3");
    second();
    first();
    expect(order(p.rows, p.hand)).toBe("j1 j2 j3 j4 j5");
    // As the notice does it for keys: only the first way back is kept.
    const back = p.hand.move("j5", "j3", "j4");
    p.hand.move("j5", null, "j1");
    back();
    expect([order(p.rows, p.hand), p.hand.any()]).toEqual(["j1 j2 j3 j4 j5", false]);
    const again = p.hand.move("j5", null, "j1"), pin = p.hand.pin("j5", true);
    p.rows.set("j5", { ...(p.rows.get("j5") as AppRecord), [HAND_AT]: "zz", [HAND_PIN]: null });
    again();
    pin();
    expect(p.rows.get("j5")).toMatchObject({ [HAND_AT]: "zz", [HAND_PIN]: null });
  });

  it("lets nobody move or pin what they may not change, and reads past a text that is no place", () => {
    const p = person(jobs(), { may: (id) => id !== "j2" });
    expect(() => p.hand.move("j2", null, "j1")).toThrow("cannot change");
    expect(() => p.hand.pin("j2", true)).toThrow("cannot change");
    expect(() => p.hand.pin("gone", true)).toThrow("not there");
    p.rows.set("j3", { ...(p.rows.get("j3") as AppRecord), [HAND_AT]: "<b>", [HAND_PIN]: "yes" });
    expect([order(p.rows, p.hand), p.hand.pinned("j3"), p.out]).toEqual(["j1 j2 j3 j4 j5", false, []]);
  });
});

// ---- in a list ---------------------------------------------------------------------------------------

const TABLES = { jobs: { one: "job", title: "name", fields: { name: "text!", hours: "number" } } };
const store = new Map<string, string>();
const localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
const $ = <E extends HTMLElement = HTMLElement>(css: string) => document.querySelector(css) as E;
const names = () => [...document.querySelectorAll("#list > li")].map((n) => (n.querySelector("b") as HTMLElement).textContent + (n.querySelector(".mk-pinned") ? "*" : "")).join(" ");
const grip = (name: string) => $<HTMLButtonElement>(`.mk-grip[aria-label="Move ${name}"]`);
const press = (el: Element, key: string) => el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
const menu = () => [...document.querySelectorAll<HTMLButtonElement>(".mk-put button")];
const pick = (text: string) => { const b = menu().find((n) => n.textContent === text); if (!b) throw new Error(`Not in the menu: ${text}`); b.click(); };
const toast = async () => { await vi.advanceTimersByTimeAsync(40); return [...document.querySelectorAll<HTMLElement>("[role=status]")].map((n) => n.textContent).join(" "); };
const undo = async () => { await vi.advanceTimersByTimeAsync(40); [...document.querySelectorAll("button")].find((n) => n.textContent === "Undo")?.click(); };

function open(p: ReturnType<typeof person>, options: Record<string, unknown> = {}) {
  document.body.innerHTML = `<script type="application/json" data-mini-tables>${JSON.stringify(TABLES)}</script><div id="find"></div><ul id="list"></ul>`;
  const mini = {
    hand: () => p.hand,
    table: () => ({ all: () => [...p.rows.values()].map((r) => ({ ...r })), get: (id: string) => p.rows.get(id) ?? null, update: () => null }),
  };
  const b = new Function("mini", "localStorage", `${blocksFor("editor(); finder(); longList();")}\nreturn { editor, finder, longList };`)(mini, localStorage);
  const found = b.finder($("#find"), "jobs", { onChange: draw, ...options });
  function draw() {
    b.longList($("#list"), found.apply(mini.table().all()), (r: AppRecord) => {
      const li = document.createElement("li"), n = document.createElement("b");
      n.textContent = String(r.name).replace("Job ", "");
      li.append(n);
      n.textContent = String(r.name);
      return li;
    });
  }
  p.onChange(draw);
  draw();
  return { ...b, draw };
}

describe("a list of a made app", () => {
  beforeEach(() => { vi.useFakeTimers(); store.clear(); document.head.innerHTML = ""; });
  afterEach(() => void vi.useRealTimers());
  const sort = () => $<HTMLSelectElement>('#find select[aria-label="Sort"]');
  const choose = (v: string) => { sort().value = v; sort().dispatchEvent(new Event("change", { bubbles: true })); };

  it("is as it was until By hand is picked, and then has a handle on each", () => {
    open(person(jobs(3)));
    expect([names(), document.querySelectorAll(".mk-grip").length, sort().value]).toEqual(["Job 1 Job 2 Job 3", 0, ""]);
    expect([...sort().options].at(-1)?.textContent).toBe("By hand");
    choose("~hand");
    expect([names(), document.querySelectorAll(".mk-grip").length]).toEqual(["Job 1 Job 2 Job 3", 3]);
  });

  it("moves with the menu and the arrow keys, says where to, and takes it back", async () => {
    const p = person(jobs(4), { who: "Sales" });
    open(p);
    choose("~hand");
    grip("Job 4").click();
    expect(menu().map((n) => n.textContent)).toEqual(["Pin to the top", "Move up", "Move to the top"]);
    pick("Move to the top");
    expect(names()).toBe("Job 4 Job 1 Job 2 Job 3");
    expect(await toast()).toContain("Job 4 moved, 1 of 4. Everyone in Sales sees this order.");
    expect($(".mk-put")).toBeNull();
    await undo();
    expect([names(), p.hand.any()]).toEqual(["Job 1 Job 2 Job 3 Job 4", false]);
    press(grip("Job 1"), "ArrowDown");
    press(grip("Job 1"), "ArrowDown");
    expect(names()).toBe("Job 2 Job 3 Job 1 Job 4");
    expect(await toast()).toContain("Job 1 moved, 3 of 4");
    expect(await toast()).not.toContain("Everyone in");
    await undo();
    expect(names()).toBe("Job 1 Job 2 Job 3 Job 4");
    press(grip("Job 1"), "ArrowUp");
    expect(names()).toBe("Job 1 Job 2 Job 3 Job 4");
  });

  it("keeps pinned ones first in every order, and among themselves", async () => {
    const p = person(jobs(5));
    open(p);
    choose("~hand");
    grip("Job 4").click();
    pick("Pin to the top");
    expect(names()).toBe("Job 4* Job 1 Job 2 Job 3 Job 5");
    expect($(".mk-pinned svg").getAttribute("aria-label")).toBe("Pinned");
    grip("Job 4").click();
    expect(menu().map((n) => n.textContent)).toEqual(["Unpin"]);
    press(menu()[0] as Element, "Escape");
    press(grip("Job 4"), "ArrowDown");
    press(grip("Job 1"), "ArrowUp");
    expect(names()).toBe("Job 4* Job 1 Job 2 Job 3 Job 5");
    choose("name");
    expect([names(), document.querySelectorAll(".mk-grip").length]).toEqual(["Job 4* Job 1 Job 2 Job 3 Job 5", 0]);
    await undo();
    expect(names()).toBe("Job 1 Job 2 Job 3 Job 4 Job 5");
  });

  it("shows everyone the team's order without asking, and leaves a person's own choice", () => {
    const p = person(jobs(3));
    const page = open(p, { sort: "name" });
    expect(sort().value).toBe("name");
    p.hand.move("j3", null, "j1");
    page.draw();
    expect([sort().value, names()]).toEqual(["~hand", "Job 3 Job 1 Job 2"]);
    choose("name");
    expect(names()).toBe("Job 1 Job 2 Job 3");
    open(p, { sort: "name" });
    expect([sort().value, names()]).toEqual(["name", "Job 1 Job 2 Job 3"]);
  });

  it("gives who may only look the order and the pins, and no handles", () => {
    const p = person(jobs(3));
    p.hand.move("j3", null, "j1");
    p.hand.pin("j2", true);
    const vic = person(p.rows, { may: () => false }), page = open(vic);
    expect([names(), document.querySelectorAll(".mk-grip").length]).toEqual(["Job 2* Job 3 Job 1", 0]);
    page.editor("jobs", vic.rows.get("j2"));
    expect(document.querySelector(".mk-pin")).toBeNull();
  });

  it("moves among what a search shows, next to its new neighbour in the whole table", () => {
    const p = person(jobs(5));
    p.rows.set("j2", { ...(p.rows.get("j2") as AppRecord), name: "Other" });
    open(p);
    choose("~hand");
    const box = $<HTMLInputElement>("#find input");
    box.value = "job";
    box.dispatchEvent(new Event("input", { bubbles: true }));
    expect(names()).toBe("Job 1 Job 3 Job 4 Job 5");
    grip("Job 5").click();
    pick("Move up");
    expect([names(), order(p.rows, p.hand)]).toEqual(["Job 1 Job 3 Job 5 Job 4", "j1 j2 j3 j5 j4"]);
  });

  it("pins from the window a record is changed in", async () => {
    const p = person(jobs(3)), page = open(p);
    page.editor("jobs", p.rows.get("j3"));
    const pin = $(".mk-head .mk-pin");
    expect([pin.textContent, pin.getAttribute("aria-pressed")]).toEqual(["Pin", "false"]);
    pin.click();
    expect([pin.textContent, pin.getAttribute("aria-pressed"), names()]).toEqual(["Pinned", "true", "Job 3* Job 1 Job 2"]);
    await undo();
    expect([pin.textContent, names()]).toEqual(["Pin", "Job 1 Job 2 Job 3"]);
  });

  it("dresses the rest of a long list as it is drawn", () => {
    const p = person(jobs(150));
    open(p);
    choose("~hand");
    expect(document.querySelectorAll(".mk-grip").length).toBe(100);
    [...document.querySelectorAll("button")].find((n) => n.textContent?.startsWith("Show"))?.click();
    expect(document.querySelectorAll(".mk-grip").length).toBe(150);
    grip("Job 150").click();
    pick("Move to the top");
    expect(names().startsWith("Job 150 Job 1 ")).toBe(true);
  });
});
