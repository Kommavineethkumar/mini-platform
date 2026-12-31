// @vitest-environment happy-dom
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { TOOL_TEMPLATES } from "../src/core/samples";
import { requestNav } from "../src/ui/nav";
import { Tools } from "../src/ui/Tools";
import { makeProps } from "./surface-fixtures";
import { click, menuItem, mount, must, settle } from "./ui-helpers";

let current: ReturnType<typeof mount> | undefined;
afterEach(() => current?.unmount());

const VIEW = (title: string, when = "Array.isArray(v)") => `defineView({ title: "${title}", priority: 3, when: (v) => ${when}, build: (v) => list(v) });`;

async function open(setup?: (t: ReturnType<typeof makeProps>) => Promise<void>) {
  const t = makeProps();
  await setup?.(t);
  current = mount(<Tools {...t.props} />);
  await settle();
  return { ...t, ui: current };
}
const titles = (ui: NonNullable<typeof current>) => ui.qa(".sf-tool-title").map((b) => b.textContent);

describe("Tools", () => {
  it("explains views and offers templates when there are none", async () => {
    const t = await open();
    expect(t.ui.host.textContent).toContain("A view is a tab of your own in the inspector");
    const rows = t.ui.qa('ul[aria-label="Templates"] button');
    expect(rows).toHaveLength(TOOL_TEMPLATES.length);
    for (const [i, row] of rows.entries()) expect(row.textContent?.startsWith(must(TOOL_TEMPLATES[i]).title)).toBe(true);
  });

  it("creates a view from the chosen template with a unique id, and a second one does not collide", async () => {
    const t = await open();
    const fromFirstTemplate = async () => {
      // The first comes from the templates on the empty screen, the next from New view's menu.
      const card = t.ui.q('ul[aria-label="Templates"] button');
      if (card) { await click(card); await settle(); return; }
      await click(t.ui.byText("button", "New view"));
      await click(document.querySelector<HTMLElement>('[role="menuitem"]'));
      await settle();
    };
    await fromFirstTemplate();
    await fromFirstTemplate();
    expect(t.services.session.listTools().map((x) => x.id)).toEqual([TOOL_TEMPLATES[0].id, `${TOOL_TEMPLATES[0].id}-2`]);
    expect(t.services.session.views.list().filter((d) => d.origin === "tool")).toHaveLength(2);
  });

  it("shows why a view was turned off, and turns it back on after a fix is saved", async () => {
    const t = await open(async ({ services }) => { await services.session.saveTool({ id: "bad", title: "Bad", source: "nope()", enabled: true }); });
    expect(t.ui.q("li")!.textContent).toMatch(/View turned off after an error: .*\./);
    expect(t.ui.q('button[role="switch"]')!.getAttribute("aria-checked")).toBe("false");
    act(() => { const ta = t.ui.q("textarea") as HTMLTextAreaElement; ta.value = VIEW("Fixed"); ta.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(t.ui.byText("button", "Save"));
    await settle();
    expect(t.services.session.listTools()[0]).toMatchObject({ enabled: true, error: undefined });
  });

  it("says when it is the view's own `when` that failed, not that there is nothing to show", async () => {
    const t = await open(async ({ services }) => {
      await services.session.run("const rows = [1, 2]; const none = null;");
      await services.session.saveTool({ id: "a", title: "A", source: VIEW("A", "isArray(v)"), enabled: true });
    });
    expect(t.ui.q('.sf-preview, [role="alert"]')?.textContent).toBe("No variable in Play fits this view. Its when failed for rows: isArray is not defined.");
    // One that fits a value says nothing of those it stops at.
    await act(async () => { await t.services.session.saveTool({ id: "a", title: "A", source: VIEW("A", "v.length > 0"), enabled: true }); });
    await settle();
    expect(t.ui.q('[role="alert"]')).toBeNull();
    expect(t.ui.host.textContent).toContain("Shows rows from Play.");
  });

  it("switches a view on and off", async () => {
    const t = await open(async ({ services }) => { await services.session.saveTool({ id: "a", title: "A", source: VIEW("A"), enabled: true }); });
    await click(t.ui.q('button[role="switch"]')!);
    await settle();
    expect(t.services.session.listTools()[0].enabled).toBe(false);
    expect(t.services.session.views.list().some((d) => d.id === "tool:a")).toBe(false);
  });

  it("previews the saved view on a playground variable that fits it", async () => {
    const t = await open(async ({ services }) => {
      await services.session.run("const letters = ['a', 'b']; const n = 5;");
      await services.session.saveTool({ id: "l", title: "L", source: VIEW("L"), enabled: true });
    });
    expect(t.ui.q('section[aria-label="Preview"] select')).toBeNull();
    expect(must(t.ui.q('section[aria-label="Preview"]')).textContent).toContain("Shows letters from Play.");
    expect(t.ui.q('section[aria-label="Preview"] [role="listbox"]')!.textContent).toContain("a");
  });

  it("lets a person pick which variable to preview when several fit", async () => {
    const t = await open(async ({ services }) => {
      await services.session.run("const letters = ['a', 'b']; const more = ['c'];");
      await services.session.saveTool({ id: "l", title: "L", source: VIEW("L"), enabled: true });
    });
    const select = t.ui.q('section[aria-label="Preview"] select') as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(["letters", "more"]);
  });

  it("says so when no variable fits", async () => {
    const t = await open(async ({ services }) => { await services.session.saveTool({ id: "l", title: "L", source: VIEW("L"), enabled: true }); });
    expect(t.ui.host.textContent).toContain("No variable in Play fits this view.");
  });

  it("duplicates, and deletes after confirming", async () => {
    const t = await open(async ({ services }) => { await services.session.saveTool({ id: "a", title: "A", source: VIEW("A"), enabled: true }); });
    const more = () => click(t.ui.q('.sf-tool-edit .sf-toolbar button[aria-label="More"]'));
    await more();
    await click(menuItem("Duplicate"));
    await settle();
    expect(titles(t.ui)).toEqual(["A", "A copy"]);
    await more();
    await click(menuItem("Delete view"));
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain("Delete this view?");
    await click([...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find((b) => b.textContent === "Delete view")!);
    await settle();
    expect(t.services.session.listTools().map((x) => x.id)).toEqual(["a"]);
  });

  it("has one primary once there is a view: Save", async () => {
    const t = await open(async ({ services }) => { await services.session.saveTool({ id: "a", title: "A", source: VIEW("A"), enabled: true }); });
    expect(must(t.ui.byText("button", "New view")).classList.contains("primary")).toBe(false);
    expect(must(t.ui.byText("button", "Save")).classList.contains("primary")).toBe(true);
    expect(t.ui.host.textContent).not.toContain("Priority");
    expect(must(t.ui.q(".sf-tool-title")).hasAttribute("title")).toBe(false);
  });

  it("selects the view a navigation request names", async () => {
    requestNav({ surface: "tools", toolId: "b" });
    const t = await open(async ({ services }) => {
      await services.session.saveTool({ id: "a", title: "A", source: VIEW("A"), enabled: true });
      await services.session.saveTool({ id: "b", title: "B", source: VIEW("B"), enabled: true });
    });
    expect(t.ui.q('.sf-tool-title[aria-current="true"]')!.textContent).toBe("B");
  });
});
