// @vitest-environment happy-dom
// Results pinned to a shared page: Sam's screen here, and Kim's rooms beside it over the same portals.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabRole } from "@mini/types";
import { Interpreter } from "../src/core/lang/interp";
import { newPage, newSnippet } from "../src/core/notebook";
import { entryOf, MINE_MOST, pinKey, type PinEntry } from "../src/core/pins";
import { Session } from "../src/core/session";
import { text, type ViewSpec } from "../src/core/views";
import { savePage } from "../src/pages";
import type { TeamAccess } from "../src/services";
import { openTeamBook, type TeamBook } from "../src/teamBook";
import { openTeamPins, type TeamPins } from "../src/teamPins";
import { openTeamValue } from "../src/teamValue";
import { openTeamViews } from "../src/teamViews";
import { Notebook } from "../src/ui/Notebook";
import { makeProps } from "./surface-fixtures";
import { device, portal, teamScope } from "./teamNet";
import { click, mount, must, settle } from "./ui-helpers";

const ROWS = "[{ city: 'Paris', n: 3 }, { city: 'Rome', n: 5 }]";
let pages: ReturnType<typeof portal>, net: ReturnType<typeof portal>, kim: TeamBook, hers: TeamPins, current: ReturnType<typeof mount> | undefined, id = "", part = "";
const ran = vi.spyOn(Interpreter.prototype, "run");
beforeEach(async () => {
  pages = portal(); net = portal();
  kim = await openTeamBook(device(teamScope("member", "Kim"), pages));
  hers = await openTeamPins(device(teamScope("member", "Kim"), net));
  id = await kim.share({ title: "Plan", snippets: [newSnippet("script", ROWS), newSnippet("text", "Where we sell")] });
  part = must(kim.page(id)?.snippets[0]).id;
  ran.mockClear();
});
afterEach(async () => { current?.unmount(); current = undefined; hers.close(); await kim.close(); });

async function open({ role = "member" as CollabRole, over = {} as Partial<TeamAccess>, at = "Plan" } = {}) {
  const dev = device(teamScope(role, "Sam"), pages), pinDev = device(teamScope(role, "Sam"), net);
  const team: TeamAccess = {
    where: () => ({ key: dev.scope().key, name: dev.scope().label.workspace }), onWhere: (f) => dev.onScope(f),
    open: () => openTeamBook(dev), openViews: () => openTeamViews(dev), openPins: () => openTeamPins(pinDev), openValue: (key) => openTeamValue(pinDev, key), session: () => new Session(), ...over,
  };
  const t = makeProps({ team });
  await savePage(t.store, { ...newPage("Diary"), snippets: [newSnippet("script", ROWS)] });
  current = mount(<Notebook {...t.props} />);
  await settle();
  await click(current.byText('[role="option"]', at));
  await settle();
  return current;
}
const button = (want: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === want);
const press = async (want: string) => { await click(must(button(want), want)); await settle(); };
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const pins = () => must(current).q('[aria-label="Pinned results"]');
const cells = (el: ParentNode | null | undefined) => [...must(el, "a table").querySelectorAll("td")].map((c) => c.textContent);
const kimPins = async (spec: ViewSpec, source = ROWS) => { await hers.pin(id, part, entryOf(spec, source)); await settle(); };
const table = (...rows: string[][]): ViewSpec => ({ kind: "table", columns: ["city", "n"], rows: rows.map((c) => ({ cells: c, value: undefined })) });

describe("pinning a result", () => {
  it("shows exactly what goes, sends that on the press and nothing before it", async () => {
    const ui = await open();
    expect(button("Pin this result…")).toBeUndefined();
    await press("Run");
    await press("Pin this result…");
    const words = must(dialog()).textContent ?? "";
    expect(words).toContain("Everyone in Design sees this copy under the snippet. It stays as it is when you run the script again.");
    expect(words).toContain("SharedWhat you see above, as words and numbersYour name, as the person who pinned itNot sharedThe files your scripts read");
    expect(words).not.toMatch(/rest of the result|printed/);
    expect(cells(dialog())).toEqual(["Paris", "3", "Rome", "5"]);
    expect(net.entries.size).toBe(0);
    await press("Pin the result");
    expect(dialog()).toBeNull();
    expect(Object.entries(net.live())).toEqual([[pinKey("usr_sam", id, part), {
      v: 1, by: "Sam", mark: expect.any(String), spec: { kind: "table", columns: ["city", "n"], rows: [{ cells: ["Paris", "3"] }, { cells: ["Rome", "5"] }] },
    }]]);
    expect(must(pins()).textContent).toContain("Pinned by youJust now");
    expect(ui.host.textContent).toContain("Pinned the result.");
    expect(hers.of(id, part)).toMatchObject([{ by: "Sam", mine: false }]);
    // One for each person and snippet: the next one takes its place.
    await press("Run");
    await press("Replace my pin…");
    expect(must(dialog()).textContent).toContain("It takes the place of the one you pinned before.");
    await press("Replace my pin");
    expect(Object.keys(net.live())).toHaveLength(1);
  });

  it("says how much of a long result goes, and that printed lines stay", async () => {
    await kim.write(id, part, "print('note'); Array.from({ length: 70 }, (_, i) => ({ i }))"); await kim.flush();
    await open();
    await press("Run");
    await press("Pin this result…");
    const words = must(dialog()).textContent ?? "";
    expect(words).toContain("What you see above, as words and numbers: first 50 of 70 rows");
    expect(words).toContain("The rest of the resultThe lines the script printed");
    expect(cells(dialog())).toHaveLength(50);
    await press("Pin the result");
    expect(must(pins()).textContent).toContain("First 50 of 70 rows");
  });

  it("stops at what looks like a secret", async () => {
    await kim.write(id, part, "[{ user: 'sam', password: 'hunter22' }]"); await kim.flush();
    await open();
    await press("Run");
    await press("Pin this result…");
    expect(must(dialog()).textContent).toContain("Row 1 looks like a secret, so this result cannot be pinned.");
    expect(button("Pin the result")?.disabled).toBe(true);
    expect(net.entries.size).toBe(0);
  });

  it("is offered only for a result of the script as it is, that ran to its end", async () => {
    await open();
    await press("Run");
    expect(button("Pin this result…")).toBeTruthy();
    await kim.write(id, part, "let x = 1;"); await kim.flush(); await settle();
    expect(button("Pin this result…")).toBeUndefined();
    await press("Run");
    expect(button("Pin this result…")).toBeUndefined();
    await kim.write(id, part, "nope()"); await kim.flush(); await settle();
    await press("Run");
    expect(button("Pin this result…")).toBeUndefined();
  });

  it("says so when the snippet went while the dialog was open, and when the team refuses", async () => {
    await open();
    await press("Run");
    await press("Pin this result…");
    net.refuse(true);
    await press("Pin the result");
    expect(must(dialog()).textContent).toContain("Nothing was changed for the team. Check your connection, then try again.");
    net.refuse(false);
    kim.removePart(id, part); await settle();
    await press("Pin the result");
    expect(must(dialog()).textContent).toContain("Someone deleted this snippet while you were here");
    expect(net.entries.size).toBe(0);
  });

  it("clears away this person's own pins whose snippets are gone, and nobody else's", async () => {
    const ui = await open(), sam = await openTeamPins(device(teamScope("member", "Sam"), net));
    await sam.pin(id, "s_gone", entryOf(text("mine"), "x"));
    await hers.pin(id, "s_gone", entryOf(text("hers"), "x"));
    await settle();
    expect(ui.host.textContent).not.toMatch(/mine|hers/);
    await press("Run"); await press("Pin this result…"); await press("Pin the result");
    expect(Object.keys(net.live()).sort()).toEqual([pinKey("usr_kim", id, "s_gone"), pinKey("usr_sam", id, part)]);
    sam.close();
  });

  it("waits for a connection, and says so", async () => {
    await open();
    await press("Run");
    net.offline("sam"); await settle();
    await press("Pin this result…");
    expect(must(dialog()).textContent).toContain("You are offline. It goes to the team when you are back online.");
    await press("Pin the result");
    expect(must(pins()).textContent).toContain("waiting for a connection");
    expect(hers.pins).toEqual([]);
    net.online("sam"); await settle();
    expect(must(pins()).textContent).not.toContain("waiting");
    expect(hers.pins).toHaveLength(1);
  });

  it("says so when the team refuses one that waited", async () => {
    await open();
    await press("Run");
    net.offline("sam"); await settle();
    await press("Pin this result…"); await press("Pin the result");
    net.refuse(true); net.online("sam"); await settle();
    expect(must(current).host.textContent).toContain("A change to your pinned results did not reach the team: it was refused once you were back online.");
    expect(pins()).toBeNull();
    expect(net.live()).toEqual({});
  });

  it("never happens on a page of the person's own, nor opens a room there", async () => {
    const openPins = vi.fn();
    await open({ at: "Diary", over: { openPins } });
    await press("Run");
    expect(must(current).q(".sf-done")).toBeTruthy();
    expect(button("Pin this result…")).toBeUndefined();
    expect(openPins).not.toHaveBeenCalled();
  });
});

describe("a pin of a teammate", () => {
  it("is read without running anything, and says when it is for an older version", async () => {
    await kimPins(table(["Paris", "3"]));
    const ui = await open();
    expect(must(pins()).textContent).toContain("Pinned by KimJust now");
    expect(cells(pins())).toEqual(["Paris", "3"]);
    expect(must(pins()).textContent).not.toContain("older version");
    expect(button("Compare with mine")).toBeUndefined();
    expect(button("Remove my pin")).toBeUndefined();
    await click(ui.q(".sf-pins td")); await click(ui.q(".sf-pins tr"));
    expect(ran).not.toHaveBeenCalled();
    await kim.write(id, part, `${ROWS}.slice(1)`); await kim.flush(); await settle();
    expect(must(pins()).textContent).toContain("Just now, for an older version of this snippet");
    expect(ran).not.toHaveBeenCalled();
  });

  it("stands beside the reader's own result, once they have one", async () => {
    await kimPins(table(["Paris", "3"], ["Rome", "5"]));
    await open();
    await press("Run");
    await press("Compare with mine");
    expect([...must(pins()).querySelectorAll("h4")].map((h) => h.textContent)).toEqual(["Kim", "Yours"]);
    expect(cells(pins())).toEqual(["Paris", "3", "Rome", "5", "Paris", "3", "Rome", "5"]);
    expect(must(pins()).textContent).toContain("Both are the same.");
    // Looking at them side by side sends nothing.
    expect(Object.keys(net.live())).toEqual([pinKey("usr_kim", id, part)]);
    await kimPins(table(["Paris", "4"]));
    expect(must(pins()).textContent).not.toContain("Both are the same.");
    await kim.write(id, part, "1"); await kim.flush(); await settle();
    expect([...must(pins()).querySelectorAll("h4")].map((h) => h.textContent)).toEqual(["Kim", "Yours, from before the snippet changed"]);
    await press("Hide mine");
    expect(cells(pins())).toEqual(["Paris", "4"]);
  });

  it("can be read and compared, and nothing more, by a person who may only look", async () => {
    await kimPins(text("42"));
    await open({ role: "viewer" });
    await press("Run");
    expect(button("Pin this result…")).toBeUndefined();
    expect(button("Compare with mine")).toBeTruthy();
  });

  it("goes when its owner removes it, while someone looks at it", async () => {
    await kimPins(text("42"));
    await open();
    await hers.remove(must(hers.pins[0])); await settle();
    expect(pins()).toBeNull();
  });

  it("can be removed by who looks after the team, after a question, and by no other teammate", async () => {
    await kimPins(text("42"));
    await hers.shareRun(id, { v: 1, mark: "m", scripts: 1, failed: [], stopped: 0, examples: 0, passed: 0 }); await settle();
    await open();
    expect([button("Remove Kim’s pin…"), button("Remove how it ran for Kim…")]).toEqual([undefined, undefined]);
    must(current).unmount();
    await open({ role: "admin" });
    await press("Remove Kim’s pin…");
    expect(must(dialog()).textContent).toContain("Only Kim can share it again.");
    expect(hers.pins).toHaveLength(1);
    await press("Remove for everyone");
    expect([hers.pins.length, hers.runs.length]).toEqual([0, 1]);
    expect(must(current).host.textContent).toContain("Removed Kim’s pin.");
    await click(must(must(current).q(".sf-ran button"))); await settle();
    await press("Remove how it ran for Kim…"); await press("Remove for everyone");
    expect(net.live()).toEqual({});
  });

  it("draws whatever another device sent without breaking the page", async () => {
    const base = { v: 1, mark: "m", by: "X" };
    const specs: unknown[] = [
      { kind: "line", points: [], series: [] }, { kind: "line", points: [{ label: "a" }, { label: "b" }], series: [{ name: "x", values: [1e308, -1e308] }] }, { kind: "line", points: [{}], series: [{ values: [1, 2, 3] }] },
      { kind: "bars", items: [] }, { kind: "bars", items: [{ n: "1e999" }, { n: -5 }, null] }, { kind: "treemap", items: [] }, { kind: "treemap", items: [{ size: 1e308 }, { size: 1e308 }] },
      { kind: "graph", nodes: [], edges: [{ from: "a", to: "b" }] }, { kind: "graph", nodes: [{ id: "a" }, { id: "a" }], edges: [{ from: "a", to: "a", kind: {} }] },
      { kind: "table", columns: [], rows: [{ cells: ["x"] }] }, { kind: "table" }, { kind: "list", rows: "no" }, { kind: "text", text: { type: "img" } },
    ];
    const ui = await open();
    // Written by somebody else than its key says: it does not show.
    await act(async () => { net.plant(pinKey("usr_lee", id, part), { ...base, spec: { kind: "text", text: "x" } }); });
    expect(pins()).toBeNull();
    for (const spec of specs) {
      await act(async () => { await (hers as unknown as { room: { update(id: string, v: unknown): Promise<void> } }).room.update(pinKey("usr_kim", id, part), { ...base, spec } as PinEntry); });
      await settle();
      expect(must(pins(), JSON.stringify(spec)).textContent).toContain("Pinned by X");
      if (button("Table")) await press("Table");
      expect(ui.q("article")).toBeTruthy();
    }
  });
});

describe("a pin of one's own", () => {
  it("is taken away on a press, and the keyboard stays with the snippet", async () => {
    const ui = await open();
    await press("Run"); await press("Pin this result…"); await press("Pin the result");
    must(button("Remove my pin")).focus();
    await press("Remove my pin");
    expect(net.live()).toEqual({});
    expect(pins()).toBeNull();
    expect(document.activeElement).toBe(ui.q(".sf-snip"));
    expect(ui.host.textContent).toContain("Removed your pin.");
  });
  it("has a limit for each person, said in words", async () => {
    for (let i = 0; i < MINE_MOST; i++) await hers.pin(id, `s_${i}`, entryOf(text("x"), "x"));
    await expect(hers.pin(id, part, entryOf(text("x"), "x"))).rejects.toThrow(`You have ${MINE_MOST} pinned results, the most one person can. Remove one first.`);
    await hers.pin(id, part, entryOf(text("x"), "x"), (p) => p.part === "s_0");
    expect(hers.pins).toHaveLength(MINE_MOST);
  });
});

describe("the room of the pins", () => {
  it("not opening leaves the page as it is, and can be tried again", async () => {
    let fail = true;
    const dev = device(teamScope("member", "Sam"), net);
    await kimPins(text("42"));
    const ui = await open({ over: { openPins: async () => { if (fail) throw new Error("no"); return openTeamPins(dev); } } });
    expect(ui.host.textContent).toContain("Pinned results, and how the page ran for others, could not be opened.");
    await press("Run");
    expect(ui.q(".sf-done")).toBeTruthy();
    fail = false;
    await press("Try again");
    expect(must(pins()).textContent).toContain("Pinned by Kim");
  });
  it("shows nothing once access is taken away", async () => {
    await kimPins(text("42"));
    await open();
    await act(async () => { net.status("access-removed"); }); await settle();
    expect(pins()).toBeNull();
    expect(button("Pin this result…")).toBeUndefined();
  });
});
