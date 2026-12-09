// @vitest-environment happy-dom
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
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

async function open(moldTalk: boolean, changes?: unknown) {
  const t = makeProps();
  await t.services.session.run(DATA);
  await t.services.session.saveTool({ id: "tasks", title: "Tasks", source: VIEW, enabled: true, ...(changes ? { changes: changes as never } : {}) });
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
