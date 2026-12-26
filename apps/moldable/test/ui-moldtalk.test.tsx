// @vitest-environment happy-dom
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Tools } from "../src/ui/Tools";
import { makeProps } from "./surface-fixtures";
import { click, mount, settle } from "./ui-helpers";

let current: ReturnType<typeof mount> | undefined;
afterEach(() => current?.unmount());

const DATA = `const tasks = [
  { title: "Ship notes", status: "open", due: "2020-01-01" },
  { title: "Fix login", status: "done", due: "2999-01-01" },
];`;
const VIEW = 'defineView({ title: "Tasks", priority: 4, when: (v) => Array.isArray(v), build: (v) => table(v) });';

async function open(moldTalk: boolean, changes?: unknown, view = VIEW, data = DATA) {
  const t = makeProps();
  await t.services.session.run(data);
  await t.services.session.saveTool({ id: "tasks", title: "Tasks", source: view, enabled: true, ...(changes ? { changes: changes as never } : {}) });
  current = mount(<Tools {...t.props} labs={{ moldTalk }} />);
  await settle();
  return { ...t, ui: current };
}

const type = (ui: NonNullable<typeof current>, text: string) => act(() => {
  const input = ui.q('section[aria-label="Change this view by talking"] input') as HTMLInputElement;
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const propose = async (ui: NonNullable<typeof current>, text: string) => {
  type(ui, text);
  await click(ui.byText("button", "Propose"));
  await settle();
};
/** The element, or a failed test saying which one is missing. */
const need = (el: Element | null | undefined, what = "element"): HTMLElement => {
  if (!el) throw new Error(`missing ${what}`);
  return el as HTMLElement;
};
const status = (ui: NonNullable<typeof current>) => need(ui.q(".sf-talk-status"), "status").textContent;
const headers = (ui: NonNullable<typeof current>) => ui.qa('section[aria-label="Preview"] > div .mo-table thead th').map((th) => th.textContent);

describe("Moldable by talking", () => {
  it("shows nothing of it while the lab is off", async () => {
    const t = await open(false);
    expect(t.ui.q('section[aria-label="Change this view by talking"]')).toBeNull();
    expect(t.ui.q('section[aria-label="Changes made by talking"]')).toBeNull();
  });

  it("proposes each part with a before and after, and changes nothing until a part is accepted", async () => {
    const t = await open(true);
    await propose(t.ui, "Put the due date first and make overdue rows red");
    const hunks = t.ui.qa(".sf-hunk");
    expect(hunks).toHaveLength(2);
    expect(hunks[0].textContent).toContain('Put "due" first');
    expect(hunks[1].textContent).toContain("Overdue");
    expect(hunks[0].querySelectorAll("caption")[0].textContent).toBe("Before");
    expect(need(hunks[0].querySelectorAll("table")[1].querySelector("th")).textContent).toBe("due");
    expect(status(t.ui)).toBe("2 changes to look at. Nothing has changed yet.");
    expect(t.services.session.listTools()[0].changes).toBeUndefined();
    expect(headers(t.ui)[0]).toBe("title");

    await click(need(t.ui.q('button[aria-label^="Accept: Put"]')));
    await settle();
    expect(t.services.session.listTools()[0].changes).toMatchObject([{ id: "c1", part: "Layout", mold: { op: "move", column: "due", to: "first" } }]);
    expect(headers(t.ui)[0]).toBe("due");
    expect(t.ui.qa(".sf-hunk")).toHaveLength(1);

    await click(need(t.ui.q('button[aria-label^="Reject: Mark"]')));
    await settle();
    expect(t.ui.qa(".sf-hunk")).toHaveLength(0);
    expect(t.services.session.listTools()[0].changes).toHaveLength(1);
    expect(t.ui.host.textContent).toContain("Nothing changed.");
  });

  it("marks accepted rows with a word as well as a colour, and undoes one change on its own", async () => {
    const t = await open(true);
    await propose(t.ui, "make overdue rows red");
    await click(need(t.ui.q('button[aria-label^="Accept:"]')));
    await settle();
    const marked = t.ui.qa('section[aria-label="Preview"] > div .mo-table tbody tr.mo-tone-danger');
    expect(marked).toHaveLength(1);
    expect(marked[0].textContent).toContain("Overdue");
    const kept = need(t.ui.q('section[aria-label="Changes made by talking"]'));
    expect(kept.textContent).toContain("Mark rows red");
    await click(need(t.ui.q('button[aria-label^="Undo: Mark rows red"]')));
    await settle();
    expect(t.services.session.listTools()[0].changes).toBeUndefined();
    expect(t.ui.qa('section[aria-label="Preview"] > div .mo-table tbody tr.mo-tone-danger')).toHaveLength(0);
  });

  it("says plainly what it could not understand", async () => {
    const t = await open(true);
    await propose(t.ui, "make it pop");
    expect(t.ui.qa(".sf-hunk")).toHaveLength(0);
    expect(need(t.ui.q(".sf-talk-missed")).textContent).toContain("I could not turn this part into a change:");
    expect(need(t.ui.q(".sf-talk-missed")).textContent).toContain("make it pop");
    expect(status(t.ui)).toBe("No change to propose.");
  });

  it("keeps an Undo for accepted changes even after the lab is turned off", async () => {
    const t = await open(false, [{ id: "c1", says: "Hide the \"status\" column", part: "Layout", mold: { op: "hide", column: "status" } }]);
    expect(headers(t.ui)).toEqual(["title", "due"]);
    await click(need(t.ui.q('button[aria-label^="Undo: Hide"]')));
    await settle();
    expect(headers(t.ui)).toEqual(["title", "status", "due"]);
  });

  it("asks which column when the name fits several, and proposes the one picked with the keyboard on its Accept", async () => {
    const t = await open(true, undefined, VIEW, 'const tasks = [{ title: "Ship", "start date": "2020-01-02", "end date": "2020-02-01" }, { title: "Fix", "start date": "2020-01-01", "end date": "2020-03-01" }];');
    await propose(t.ui, "sort by date, newest first");
    expect(t.ui.qa(".sf-hunk")).toHaveLength(0);
    const ask = need(t.ui.q('fieldset[aria-label="Which column do you mean by “sort by date, newest first”?"]'), "question");
    // the rows happen to be in that order by start date already: still asked, and said when picked
    await click(need([...ask.querySelectorAll("button")].find((b) => b.textContent === "start date")));
    expect(status(t.ui)).toBe("With start date, the view already looks like that.");
    expect(t.ui.qa(".sf-hunk")).toHaveLength(0);
    await propose(t.ui, "put the date first");
    const which = need(t.ui.q('fieldset[aria-label^="Which column"]'), "question");
    expect(which.querySelector("p")?.textContent).toBe("put the date first: which column do you mean?");
    expect([...which.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["start date", "end date"]);
    expect(status(t.ui)).toBe("Pick the column you mean. Nothing has changed yet.");
    await click(need([...which.querySelectorAll("button")][1]));
    await settle();
    expect(t.ui.q('fieldset[aria-label^="Which column"]')).toBeNull();
    expect(t.ui.qa(".sf-hunk")).toHaveLength(1);
    expect(document.activeElement?.getAttribute("aria-label")).toBe('Accept: Put "end date" first');
    expect(t.services.session.listTools()[0].changes).toBeUndefined();
    await click(document.activeElement as HTMLElement);
    await settle();
    expect(headers(t.ui)[0]).toBe("end date");
  });

  it("says when a change takes the place of an accepted one, replaces it, and brings it back on Undo", async () => {
    const t = await open(true);
    await propose(t.ui, "show only the first 1");
    await click(need(t.ui.q('button[aria-label^="Accept:"]')));
    await settle();
    await propose(t.ui, "sort by title and show only the first 2");
    const hunks = t.ui.qa(".sf-hunk");
    expect(hunks.map((h) => h.querySelector(".sf-hunk-instead")?.textContent)).toEqual(["This takes the place of a change you accepted: Show only the first row. Undo brings it back."]);
    expect(hunks[0].querySelectorAll("table")[1].querySelectorAll("tbody tr")).toHaveLength(2);
    await click(need(t.ui.q('button[aria-label="Accept: Show only the first 2 rows"]')));
    await settle();
    const rows = () => t.ui.qa('section[aria-label="Preview"] > div .mo-table tbody tr').length;
    expect(t.services.session.listTools()[0].changes?.map((c) => c.says)).toEqual(["Show only the first 2 rows"]);
    expect(rows()).toBe(2);
    await click(need(t.ui.q('button[aria-label="Undo: Show only the first 2 rows"]')));
    await settle();
    expect(t.services.session.listTools()[0].changes?.map((c) => c.says)).toEqual(["Show only the first row"]);
    expect(rows()).toBe(1);
    expect(need(t.ui.q('section[aria-label="Changes made by talking"] output')).textContent).toBe("Undone: Show only the first 2 rows. Back as before: Show only the first row.");
  });

  it("proposes a suggestion in one press", async () => {
    const t = await open(true);
    const idea = t.ui.qa('[aria-label="Suggestions"] button')[0];
    expect(idea).toBeDefined();
    await click(idea);
    await settle();
    expect(t.ui.qa(".sf-hunk").length).toBeGreaterThan(0);
  });

  it("adds a change once when Accept is pressed twice before the save lands", async () => {
    const t = await open(true);
    await propose(t.ui, "put the due date first");
    const accept = need(t.ui.q('button[aria-label^="Accept: Put"]'));
    await act(async () => { accept.click(); accept.click(); });
    await settle();
    expect(t.services.session.listTools()[0].changes).toHaveLength(1);
    expect(t.ui.qa(".sf-hunk")).toHaveLength(0);
  });

  it("keeps the pending proposal when the view is full and accepts it after Undo", async () => {
    const changes = Array.from({ length: 100 }, (_, i) => ({
      id: `c${i + 1}`, says: i % 2 ? "Move due last" : "Move due first", part: "Layout",
      mold: { op: "move", column: "due", to: i % 2 ? "last" : "first" },
    }));
    const t = await open(true, changes);
    const save = vi.spyOn(t.services.session, "saveTool");
    await propose(t.ui, "put status first");
    await click(need(t.ui.q('button[aria-label^="Accept: Put"]')));
    await settle();
    expect(t.services.session.listTools()[0].changes).toEqual(changes);
    expect(save).not.toHaveBeenCalled();
    expect(headers(t.ui)[0]).toBe("title");
    expect(need(t.ui.q("output.sf-talk-status")).textContent).toContain("Undo a change to make room");
    expect(t.ui.qa(".sf-hunk")).toHaveLength(1);

    await click(need(t.ui.q('button[aria-label="Undo: Move due last"]')));
    await settle();
    expect(t.services.session.listTools()[0].changes).toHaveLength(99);
    await click(need(t.ui.q('button[aria-label^="Accept: Put"]')));
    await settle();
    const saved = t.services.session.listTools()[0].changes;
    expect(saved).toHaveLength(100);
    expect(new Set(saved?.map(c => c.id)).size).toBe(100);
    expect(status(t.ui)).toContain("Accepted:");
    expect(headers(t.ui)[0]).toBe("status");
    expect(t.ui.qa(".sf-hunk")).toHaveLength(0);
  });

  it("keeps an oversized rename proposal without claiming it was saved", async () => {
    const t = await open(true);
    const save = vi.spyOn(t.services.session, "saveTool");
    await propose(t.ui, `rename title to ${"a".repeat(190)}`);
    await click(need(t.ui.q('button[aria-label^="Accept: Rename"]')));
    await settle();
    expect(t.services.session.listTools()[0].changes).toBeUndefined();
    expect(headers(t.ui)[0]).toBe("title");
    expect(need(t.ui.q("output.sf-talk-status")).textContent).toContain("shorter");
    expect(save).not.toHaveBeenCalled();
    expect(t.ui.qa(".sf-hunk")).toHaveLength(1);
  });

  it("keeps a rename at the saved description limit across reload and allows Undo with the lab off", async () => {
    const t = await open(true);
    const name = "a".repeat(200 - 'Rename "title" to ""'.length);
    await propose(t.ui, `rename title to ${name}`);
    await click(need(t.ui.q('button[aria-label^="Accept: Rename"]')));
    await settle();
    expect(status(t.ui)).toContain("Accepted:");
    const saved = t.services.session.listTools();
    expect(saved[0].changes?.[0].says).toHaveLength(200);
    t.ui.unmount();

    const reloaded = makeProps();
    await reloaded.services.session.run(DATA);
    await reloaded.services.session.loadTools(JSON.parse(JSON.stringify(saved)));
    current = mount(<Tools {...reloaded.props} labs={{ moldTalk: false }} />);
    await settle();
    expect(headers(current)[0]).toBe(name);
    await click(need(current.q('button[aria-label^="Undo: Rename"]')));
    await settle();
    expect(headers(current)[0]).toBe("title");
    expect(reloaded.services.session.listTools()[0].changes).toBeUndefined();
  });

  it("says so and keeps the proposal when a change cannot be saved", async () => {
    const t = await open(true);
    await propose(t.ui, "put the due date first");
    const session = t.services.session;
    const save = session.saveTool.bind(session);
    session.saveTool = () => Promise.reject(new Error("disk full"));
    await click(need(t.ui.q('button[aria-label^="Accept: Put"]')));
    await settle();
    expect(status(t.ui)).toContain("Could not save");
    expect(t.ui.qa(".sf-hunk")).toHaveLength(1);
    expect(session.listTools()[0].changes).toBeUndefined();

    session.saveTool = save;
    await click(need(t.ui.q('button[aria-label^="Accept: Put"]')));
    await settle();
    expect(session.listTools()[0].changes).toHaveLength(1);
    expect(status(t.ui)).toContain("Accepted");
  });
});

const ROWS = `const tasks = [
  { title: "Ship notes", owner: "Maya", n: 12 },
  { title: "Fix login", owner: "Dev", n: 3 },
  { title: "Write docs", owner: "Maya", n: 30 },
];`;
const LIST = 'defineView({ title: "Tasks", priority: 4, when: (v) => Array.isArray(v), build: (v) => list(v, (x) => x.title, (x) => x.owner) });';
const BARS = 'defineView({ title: "Tasks", priority: 4, when: (v) => Array.isArray(v), build: (v) => bars(v, (x) => x.n, (x) => x.title) });';
const NODES = `const tasks = [
  { title: "src", kids: [{ title: "main.ts", kids: [] }, { title: "test", kids: [{ title: "a.test.ts", kids: [] }] }] },
  { title: "docs", kids: [{ title: "intro.md", kids: [] }] },
];`;
const TREE = 'defineView({ title: "Tasks", priority: 4, when: (v) => Array.isArray(v), build: (v) => tree(v, (x) => x.kids, (x) => x.title) });';
const preview = (ui: NonNullable<typeof current>, sel: string) => ui.qa(`section[aria-label="Preview"] > ${sel}`);
const acceptFirst = async (ui: NonNullable<typeof current>) => {
  await click(need(ui.q('button[aria-label^="Accept:"]'), "Accept"));
  await settle();
};

describe("Moldable by talking: groups, lists, bar charts and trees", () => {
  it("groups table rows under a header with a count, in the preview and once accepted, and undoes it", async () => {
    const t = await open(true, undefined, VIEW, ROWS);
    await propose(t.ui, "group by owner");
    const hunk = need(t.ui.q(".sf-hunk"), "hunk");
    expect(hunk.textContent).toContain('Group rows by "owner"');
    expect(hunk.textContent).toContain('under 2 headers by "owner": Dev (1), Maya (2)');
    const after = hunk.querySelectorAll("table")[1];
    expect([...after.querySelectorAll(".mo-group-head th")].map((th) => th.textContent)).toEqual(["owner: Dev1 row", "owner: Maya2 rows"]);
    expect(t.ui.q('section[aria-label="Preview"] > div .mo-group-head')).toBeNull();

    await acceptFirst(t.ui);
    const heads = t.ui.qa('section[aria-label="Preview"] > div .mo-table tbody.mo-group th[scope="rowgroup"]');
    expect(heads.map((th) => th.textContent)).toEqual(["owner: Dev1 row", "owner: Maya2 rows"]);
    const items = t.ui.qa('section[aria-label="Preview"] > div .mo-table tbody tr.mo-item');
    expect(items.map((r) => r.querySelector("td")?.textContent)).toEqual(["Fix login", "Ship notes", "Write docs"]);
    expect(items.map((r) => r.tabIndex)).toEqual([0, -1, -1]);
    await click(need(t.ui.q('button[aria-label^="Undo: Group"]'), "Undo"));
    await settle();
    expect(t.ui.q('section[aria-label="Preview"] > div .mo-group-head')).toBeNull();
  });

  it("orders the groups by size once grouped, previewed with the headers in their new order", async () => {
    const t = await open(true, undefined, VIEW, ROWS);
    await propose(t.ui, "group by owner");
    await acceptFirst(t.ui);
    await propose(t.ui, "largest groups first");
    const hunk = need(t.ui.q(".sf-hunk"), "hunk");
    expect(hunk.textContent).toContain("Order the groups by size, largest first");
    expect(hunk.textContent).toContain("the groups go by size, largest first: Maya (2), Dev (1)");
    const [before, after] = hunk.querySelectorAll("table");
    const heads = (el: Element) => [...el.querySelectorAll(".mo-group-head th")].map((th) => th.textContent);
    expect(heads(before)).toEqual(["owner: Dev1 row", "owner: Maya2 rows"]);
    expect(heads(after)).toEqual(["owner: Maya2 rows", "owner: Dev1 row"]);
    await acceptFirst(t.ui);
    expect(t.services.session.listTools()[0].changes?.map((c) => c.mold.op)).toEqual(["group", "groupOrder"]);
    const live = t.ui.qa('section[aria-label="Preview"] > div .mo-table th[scope="rowgroup"]');
    expect(live.map((th) => th.textContent)).toEqual(["owner: Maya2 rows", "owner: Dev1 row"]);
    await click(need(t.ui.q('button[aria-label^="Undo: Order the groups"]'), "Undo"));
    await settle();
    expect(t.ui.qa('section[aria-label="Preview"] > div .mo-table th[scope="rowgroup"]').map((th) => th.textContent)).toEqual(["owner: Dev1 row", "owner: Maya2 rows"]);
  });

  it("draws a number column as bars in its cells: previewed on its own, accepted on its own, the number kept as text", async () => {
    const t = await open(true, undefined, VIEW, ROWS);
    await propose(t.ui, "Show n as bars and put owner first");
    const hunks = t.ui.qa(".sf-hunk");
    expect(hunks.map((h) => need(h.querySelector(".sf-hunk-head")).textContent)).toEqual(['Style Draw "n" as a small bar in each cell, beside the number', 'Layout Put "owner" first']);
    const [before, after] = hunks[0].querySelectorAll("table");
    expect(before.querySelector(".mo-cellbar")).toBeNull();
    const fills = [...after.querySelectorAll<HTMLElement>(".mo-cellbar-fill")].map((f) => f.style.inlineSize);
    expect(fills).toEqual(["40%", "10%", "100%"]);
    expect(after.querySelector(".mo-cellbar-track")?.getAttribute("aria-hidden")).toBe("true");
    expect([...after.querySelectorAll("tbody tr")].map((r) => r.lastElementChild?.textContent)).toEqual(["12", "3", "30"]);
    // Nothing is drawn until the part is accepted, and the other part stays to decide on.
    expect(t.ui.q('section[aria-label="Preview"] > div .mo-cellbar')).toBeNull();
    await acceptFirst(t.ui);
    expect(t.services.session.listTools()[0].changes).toMatchObject([{ part: "Style", mold: { op: "bars", column: "n" } }]);
    expect(t.ui.qa(".sf-hunk")).toHaveLength(1);
    const cells = t.ui.qa('section[aria-label="Preview"] > div .mo-table tbody tr.mo-item td:last-child');
    expect(cells.map((td) => td.textContent)).toEqual(["12", "3", "30"]);
    expect(cells.every((td) => td.querySelector(".mo-cellbar-fill"))).toBe(true);
  });

  it("marks a list item with a word as well as a colour, previewed as a list", async () => {
    const t = await open(true, undefined, LIST, ROWS);
    await propose(t.ui, "sort A to Z and mark Fix login green");
    const hunks = t.ui.qa(".sf-hunk");
    expect(hunks.map((h) => need(h.querySelector(".sf-hunk-part")).textContent)).toEqual(["Items", "Style"]);
    expect(need(hunks[1].querySelectorAll("figure")[1], "after").textContent).toContain("Fix login");
    expect(hunks[1].querySelectorAll("figure")[1].querySelector(".mo-tone-ok .mo-row-note")?.textContent).toBe("Fix login");
    await click(need(t.ui.q('button[aria-label^="Accept: Mark"]'), "Accept"));
    await settle();
    const options = preview(t.ui, '[role="listbox"]')[0].querySelectorAll('[role="option"]');
    expect([...options].map((o) => o.className.includes("mo-tone-ok"))).toEqual([false, true, false]);
    expect(options[1].querySelector(".mo-row-note")?.textContent).toBe("Fix login");
    expect(t.services.session.listTools()[0].changes).toMatchObject([{ part: "Style", mold: { op: "mark", column: "item" } }]);
  });

  it("colours bars by a rule and draws the word beside the value, in the chart and its table", async () => {
    const t = await open(true, undefined, BARS, ROWS);
    await propose(t.ui, "colour bars over 10 red");
    const hunk = need(t.ui.q(".sf-hunk"), "hunk");
    expect(hunk.textContent).toContain('Colour bars red, with the word "Over 10", where the value is over 10');
    expect(hunk.querySelectorAll("figure svg")).toHaveLength(2);
    await acceptFirst(t.ui);
    const chart = need(preview(t.ui, ".mo-charted")[0], "chart");
    expect(chart.querySelectorAll("rect.mo-bar-danger")).toHaveLength(2);
    expect([...chart.querySelectorAll(".mo-bar-note")].map((n) => n.textContent)).toEqual(["Over 10", "Over 10"]);
    expect(chart.querySelector("svg")?.getAttribute("aria-label")).toContain("2 marked");
    await click(need(t.ui.byText('[role="radio"], button', "Table"), "Table"));
    await settle();
    expect(need(preview(t.ui, ".mo-charted")[0]).querySelectorAll("tr.mo-tone-danger .mo-row-note")).toHaveLength(2);
  });

  it("opens a tree to a depth and hides nodes by a rule, each previewed as lines", async () => {
    const t = await open(true, undefined, TREE, NODES);
    const items = () => preview(t.ui, '[role="tree"]')[0].querySelectorAll('[role="treeitem"]');
    expect(items()).toHaveLength(2);
    await propose(t.ui, "open two levels and hide nodes named test");
    const hunks = t.ui.qa(".sf-hunk");
    expect(hunks).toHaveLength(2);
    expect(need(hunks[0].querySelectorAll("figure")[1]).querySelectorAll("li")).toHaveLength(6);
    expect(hunks[1].textContent).toContain("1 node matches and would be hidden, with everything under it.");
    await click(need(t.ui.q('button[aria-label^="Accept: Open"]'), "Accept"));
    await settle();
    expect([...items()].map((i) => i.textContent)).toEqual(["src", "main.ts", "test", "a.test.ts", "docs", "intro.md"]);
    await click(need(t.ui.q('button[aria-label^="Accept: Hide"]'), "Accept"));
    await settle();
    expect([...items()].map((i) => i.textContent)).toEqual(["src", "main.ts", "docs", "intro.md"]);
    await click(need(t.ui.q('button[aria-label^="Undo: Open"]'), "Undo"));
    await settle();
    expect([...items()].map((i) => i.textContent)).toEqual(["src", "docs"]);
  });

  it("names what a tree cannot take, and what it does understand", async () => {
    const t = await open(true, undefined, TREE, NODES);
    await propose(t.ui, "sort by name");
    const missed = need(t.ui.q(".sf-talk-missed"), "missed");
    expect(missed.textContent).toContain("sort by name");
    expect(missed.textContent).toContain("a tree keeps its own order");
    expect(missed.textContent).toContain("open the tree a number of levels deep");
  });
});
