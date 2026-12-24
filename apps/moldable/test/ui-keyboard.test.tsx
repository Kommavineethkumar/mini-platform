// @vitest-environment happy-dom
// Moldable by keyboard alone: the keyboard follows what it opened, and stays nearby when the button it was on leaves with
// what it did. On a Mac, Ctrl+K and Ctrl+P stay the text field's own.
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { savePage } from "../src/pages";
import { App } from "../src/ui/App";
import { ChartView } from "../src/ui/ChartViews";
import { Examples } from "../src/ui/Examples";
import { Notebook } from "../src/ui/Notebook";
import { Spotter } from "../src/ui/Spotter";
import { Tools } from "../src/ui/Tools";
import { makeProps } from "./surface-fixtures";
import { click, fakeServices, key, menuItem, mount, must, settle } from "./ui-helpers";

// happy-dom answers false in a page nobody clicked.
document.hasFocus = () => true;
let current: ReturnType<typeof mount> | undefined;
afterEach(() => { current?.unmount(); current = undefined; vi.unstubAllGlobals(); });
const at = () => document.activeElement as HTMLElement;
const say = () => at().getAttribute("aria-label") ?? at().textContent;
const press = async (el: HTMLElement | null | undefined) => { const b = must(el); b.focus(); expect(at()).toBe(b); await click(b); await settle(); };

/** The app in a pane `width` wide. */
async function openApp(width: number, script = "[{ a: 1 }]", coach = false) {
  const f = fakeServices();
  await f.store.set("play:source", script);
  if (!coach) await f.store.set("coach", { dismissed: true });
  vi.stubGlobal("ResizeObserver", class { constructor(private cb: (e: unknown[]) => void) {} observe(el: Element) { if (el.classList.contains("mo")) this.cb([{ contentRect: { width } }]); } disconnect() {} unobserve() {} });
  current = mount(<App services={f.services} />);
  await settle();
  return { ...f, ui: current };
}

describe("a narrow pane, where the inspector covers the section", () => {
  it("moves the keyboard into the inspector, and back to the section on Back", async () => {
    const { ui } = await openApp(500);
    await press(ui.byText("button", "Run and inspect"));
    await vi.waitFor(() => expect(ui.q("[data-pane]")).toBeTruthy());
    await settle();
    expect(ui.q('[data-region="surface"]')?.hidden).toBe(true);
    expect(at()).toBe(ui.q("[data-pane]"));
    await press(ui.byText(".mo-dock-head button", "Back"));
    expect(at()).toBe(ui.q('[data-region="surface"]'));
  });
  it("comes back to the section when the last pane is closed", async () => {
    const { ui } = await openApp(500);
    await press(ui.byText("button", "Run and inspect"));
    await vi.waitFor(() => expect(ui.q("[data-pane]")).toBeTruthy());
    await settle();
    await press(ui.q('button[aria-label="Close pane"]'));
    expect(at()).toBe(ui.q('[data-region="surface"]'));
  });
});

describe("leaving a section from inside it", () => {
  it("does not take the keyboard from another window, as when a page's row is pressed in Mini's sidebar", async () => {
    const f = fakeServices();
    const page = { id: "p1", title: "Notes", snippets: [], updated: 1 };
    await savePage(f.store, page as never);
    const away = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    current = mount(<App services={f.services} />);
    await settle();
    (document.activeElement as HTMLElement | null)?.blur();
    current.unmount();
    current = mount(<App services={f.services} open={{ page: "p1", seq: 1 }} />);
    await settle();
    await vi.waitFor(() => expect(current?.q('[aria-label="Notebook"]')).toBeTruthy());
    expect(at()).toBe(document.body);
    away.mockRestore();
  });
  it("Load sample notebook, on the strip that goes, puts the keyboard in the notebook", async () => {
    const { ui } = await openApp(1200, "1", true);
    await press(ui.byText(".mo-coach button", "Load sample notebook"));
    await vi.waitFor(() => expect(ui.q('[aria-label="Notebook"]')).toBeTruthy());
    expect(at()).toBe(ui.q('[data-region="surface"]'));
  });
  it("Skip goes on to the script below", async () => {
    const { ui } = await openApp(1200, "1", true);
    await press(ui.byText(".mo-coach button", "Skip"));
    expect(at()).toBe(ui.q(".mo-editor-input"));
  });
});

describe("the notebook", () => {
  const open = async () => {
    const t = makeProps();
    await savePage(t.services.store, { id: "p_a", title: "A", snippets: [{ id: "s1", kind: "text", source: "See [[B]] and [[Nowhere]]." }], updated: 2 });
    await savePage(t.services.store, { id: "p_b", title: "B", snippets: [{ id: "s2", kind: "text", source: "Hello" }], updated: 1 });
    await t.services.store.set("nb:page", "p_a");
    current = mount(<Notebook {...t.props} />);
    await settle();
    return current;
  };
  const link = (ui: NonNullable<typeof current>, name: string) => [...ui.qa(".sf-prose a, .sf-prose button")].find((b) => b.textContent === name);
  it("goes to the page a link opens, and back to the link on Not now", async () => {
    const ui = await open();
    await press(link(ui, "Nowhere"));
    await press(ui.byText("button", "Not now"));
    expect(at().textContent).toBe("Nowhere");
    await press(link(ui, "B"));
    expect(ui.q("article")?.getAttribute("aria-label")).toBe("B");
    expect((at() as HTMLInputElement).value).toBe("B");
    await press(ui.byText("nav.sf-back button", "A"));
    expect((at() as HTMLInputElement).value).toBe("A");
  });
  it("goes to the title of a page that Duplicate page or Import as new page made", async () => {
    const ui = await open();
    const title = () => (at() as HTMLInputElement).value;
    await press(ui.q('.sf-toolbar button[aria-label="More"]'));
    await click(menuItem("Duplicate page"));
    await settle();
    expect(at().closest(".sf-toolbar")).toBeTruthy();
    expect(title()).toBe("A copy");
    await press(ui.q('.sf-toolbar button[aria-label="More"]'));
    await click(menuItem("Import markdown…"));
    await settle();
    const text = document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea') as HTMLTextAreaElement;
    await act(async () => { text.value = "# Brought in\n\nWords"; text.dispatchEvent(new Event("input", { bubbles: true })); });
    await press([...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find((b) => b.textContent === "Import as new page"));
    await settle();
    expect(title()).toBe("Brought in");
  });
  it("goes to a snippet when it is added, and to Add snippet when the last one is deleted", async () => {
    const ui = await open();
    await press(ui.byText("button", "Add snippet"));
    await click(menuItem("Script"));
    await settle();
    expect(at()).toBe(ui.qa(".sf-snip")[1]?.querySelector("textarea"));
    for (let n = 2; n > 0; n--) {
      await press(ui.qa('.sf-snip button[aria-label="More"]')[0]);
      await click(menuItem("Delete snippet"));
      await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
    }
    expect(ui.qa(".sf-snip")).toHaveLength(0);
    expect(at().textContent).toContain("Add snippet");
  });
});

describe("changes made by talking", () => {
  const VIEW = 'defineView({ title: "Tasks", priority: 4, when: (v) => Array.isArray(v), build: (v) => table(v) });';
  const open = async () => {
    const t = makeProps();
    await t.services.session.run('const tasks = [{ title: "Ship", due: "2020-01-01" }, { title: "Fix", due: "2999-01-01" }];');
    await t.services.session.saveTool({ id: "tasks", title: "Tasks", source: VIEW, enabled: true });
    current = mount(<Tools {...t.props} labs={{ moldTalk: true }} />);
    await settle();
    const input = must(current.q('section[aria-label="Change this view by talking"] input')) as HTMLInputElement;
    await act(() => { input.value = "Put the due date first and make overdue rows red"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await press(current.byText("button", "Propose"));
    expect(current.qa(".sf-hunk")).toHaveLength(2);
    return current;
  };
  it("Reject goes to the next change's Reject, and then to the field", async () => {
    const ui = await open();
    await press(ui.byText(".sf-hunk button", "Reject"));
    expect(at()).toBe(ui.byText(".sf-hunk button", "Reject"));
    await press(at());
    expect(say()).toBe("Say what to change");
  });
  it("Accept goes to the next Accept, and Undo to the next Undo, then its section", async () => {
    const ui = await open();
    await press(ui.byText(".sf-hunk button", "Accept"));
    expect(at()).toBe(ui.byText(".sf-hunk button", "Accept"));
    await press(at());
    await press(ui.byText(".sf-talked button", "Undo"));
    expect(at()).toBe(ui.byText(".sf-talked button", "Undo"));
    await press(at());
    expect(say()).toBe("Changes made by talking");
  });
});

describe("keys", () => {
  const mac = () => vi.stubGlobal("navigator", { ...navigator, platform: "MacIntel", userAgent: "Macintosh; Intel Mac OS X", language: "en" });
  const down = (el: HTMLElement, k: string, o: KeyboardEventInit) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o }); act(() => { el.dispatchEvent(e); }); return e; };
  it("on a Mac, Ctrl+K and Ctrl+P are left to the script field, and the Command key does what they did", async () => {
    mac();
    const { ui } = await openApp(1200, "print(1); 2");
    const field = must(ui.q(".mo-editor-input"));
    expect(down(field, "k", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(down(field, "p", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(down(field, "p", { metaKey: true }).defaultPrevented).toBe(true);
    expect(down(field, "k", { metaKey: true }).defaultPrevented).toBe(true);
    await settle();
  });
  it("Enter that ends an input method's word opens nothing in the search", async () => {
    const t = makeProps();
    const onClose = vi.fn();
    current = mount(<Spotter {...t.props} open onClose={onClose} onOpenSurface={() => {}} />);
    await settle();
    const input = must(document.querySelector<HTMLInputElement>('[role="combobox"]'));
    expect(document.querySelectorAll('[role="option"]').length).toBeGreaterThan(0);
    key(input, "Enter", { isComposing: true });
    expect(onClose).not.toHaveBeenCalled();
    key(input, "Enter");
    expect(onClose).toHaveBeenCalled();
  });
  it("Escape in Find examples clears it and stays there", async () => {
    const t = makeProps();
    await t.services.session.run('example("one", () => 1);');
    current = mount(<Examples {...t.props} />);
    await settle();
    const field = must(current.q('input[type="search"]')) as HTMLInputElement;
    field.focus();
    await act(() => { field.value = "x"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    key(field, "Escape");
    expect(field.value).toBe("");
    expect(at()).toBe(field);
  });
  it("a graph wider than its pane can be scrolled from the keyboard", () => {
    current = mount(<ChartView spec={{ kind: "graph", nodes: [{ id: "a", label: "A", value: 1 }], edges: [] } as never} onInspect={() => {}} />);
    expect(current.q(".mo-scroll")?.tabIndex).toBe(0);
  });
});
