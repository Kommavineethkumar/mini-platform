// @vitest-environment happy-dom
import { Interpreter } from "@mini/moldscript";
import { useEffect, useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Session } from "../src/core/session";
import { RAW_ID } from "../src/core/views";
import { App } from "../src/ui/App";
import { defaultView, Pane } from "../src/ui/Pane";
import { MAX_PANES, pushPane, type PaneState } from "../src/ui/panes";
import { click, fakeServices, menuItem, mount, must, settle } from "./ui-helpers";

const noop = () => {};
let current: ReturnType<typeof mount> | undefined;
afterEach(() => current?.unmount());

const pane = (value: unknown, label = "value"): PaneState => ({ id: 1, value, label, pinned: false });
function showPane(services: ReturnType<typeof fakeServices>["services"], value: unknown) {
  current = mount(<Pane pane={pane(value)} index={0} count={1} services={services} rev={0} onInspect={noop} onPin={noop} onClose={noop} onCloseOthers={noop} />);
  return current;
}
const selectedTab = () => current!.q('[role="tab"][aria-selected="true"]')!.textContent;

describe("pane rules", () => {
  it("replaces unpinned panes right of the one activated, and keeps pinned ones", () => {
    let panes = pushPane([], "a", "A");
    panes = pushPane(panes, "b", "B", 0);
    panes = pushPane(panes, "c", "C", 1);
    expect(panes.map((p) => p.label)).toEqual(["A", "B", "C"]);
    panes[2].pinned = true;
    expect(pushPane(panes, "d", "D", 0).map((p) => p.label)).toEqual(["A", "C", "D"]);
    expect(pushPane(panes, "d", "D", 1).map((p) => p.label)).toEqual(["A", "B", "C", "D"]);
  });

  it("opening from a surface replaces every unpinned pane", () => {
    const panes = pushPane(pushPane([], "a", "A"), "b", "B", 0);
    panes[0].pinned = true;
    expect(pushPane(panes, "c", "C").map((p) => p.label)).toEqual(["A", "C"]);
  });

  it("never holds more than the maximum; the oldest unpinned pane drops", () => {
    let panes: PaneState[] = [];
    for (let i = 0; i < MAX_PANES + 3; i++) panes = pushPane(panes, i, `P${i}`, i - 1);
    expect(panes).toHaveLength(MAX_PANES);
    expect(panes[0].label).toBe("P3");
    expect(panes[MAX_PANES - 1].label).toBe(`P${MAX_PANES + 2}`);
  });

  it("labels a pane with a preview of the value when no label is given", () => {
    expect(pushPane([], [1, 2, 3])[0].label).toBe("Array(3)");
  });
});

describe("copy as a table", () => {
  it("copies what the table shows, in its order, for a spreadsheet", async () => {
    const { services } = fakeServices();
    const t = showPane(services, [{ name: "Bo", note: "two\nlines" }, { name: "Ana", note: "" }]);
    await settle();
    click(must(t.q("th button")));
    click(must(t.q('button[aria-label="More"]')));
    click(menuItem("Copy as a table"));
    await settle();
    expect(services.copy).toHaveBeenCalledWith('name\tnote\nAna\t\nBo\t"two\nlines"');
    expect(t.q(".mo-pane-said")!.textContent).toBe("Copied 2 rows.");
  });
  it("copies it as Markdown too, and says when only the first rows fit", async () => {
    const { services } = fakeServices();
    const t = showPane(services, [{ name: "Bo", n: 2 }, { name: "Ana", n: 1 }]);
    await settle();
    click(must(t.q("th button")));
    click(must(t.q('button[aria-label="More"]')));
    click(menuItem("Copy as a Markdown table"));
    await settle();
    expect(services.copy).toHaveBeenCalledWith("| name | n |\n| --- | ---: |\n| Ana | 1 |\n| Bo | 2 |\n");
    expect(t.q(".mo-pane-said")?.textContent).toBe("Copied 2 rows as Markdown.");
    t.unmount();
    const many = showPane(services, Array.from({ length: 1200 }, (_, n) => ({ n, even: n % 2 === 0 })));
    await settle();
    click(must(many.q('button[aria-label="More"]')));
    click(menuItem("Copy as a Markdown table"));
    await settle();
    expect(many.q(".mo-pane-said")?.textContent).toBe("Copied the first 200 of 1,200 rows.");
  });
  it("is not offered for a view that is not a table", async () => {
    const { services } = fakeServices();
    const t = showPane(services, "a\nb");
    await settle();
    click(must(t.q('button[aria-label="More"]')));
    expect(document.body.textContent).not.toContain("Copy as a table");
  });
});

describe("a chart as a picture", () => {
  it("is offered while the chart is on screen, and not for its table", async () => {
    const { services } = fakeServices();
    const t = showPane(services, [12, 18, 9]);
    await settle();
    click(t.byText('[role="tab"]', "Line")!);
    await settle();
    const more = must(t.q('button[aria-label="More"]'));
    click(more);
    expect(document.body.textContent).toContain("Copy as a picture");
    expect(document.body.textContent).toContain("Save as a picture");
    click(more);
    click(t.qa(".mo-charted button, .mo-charted [role=radio], .mo-charted [role=tab]").find((x) => x.textContent?.trim() === "Table")!);
    await settle();
    click(more);
    expect(document.body.textContent).not.toContain("Save as a picture");
    expect(document.body.textContent).toContain("Copy as a table");
  });
  it("can be saved as a file from its table", async () => {
    const made: Blob[] = [], names: string[] = [];
    const url = vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { made.push(b as Blob); return "blob:x"; });
    const press = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
    const { services } = fakeServices();
    const t = showPane(services, [{ city: "Oslo", n: 2 }, { city: "Rome", n: 1 }]);
    await settle();
    click(must(t.q('button[aria-label="More"]')));
    click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent?.includes("Save as a CSV file"))!);
    await settle();
    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(/\.csv$/);
    expect(await made[0].text()).toContain("city,n\r\nOslo,2\r\nRome,1\r\n");
    expect(t.q(".mo-pane-said")?.textContent).toBe("Sent 2 rows to your downloads.");
    url.mockRestore(); press.mockRestore();
  });
});

describe("a view that is changed elsewhere", () => {
  it("while a pane opens on it stays on, and the pane shows the newer one", async () => {
    const { services, store } = fakeServices(), { session } = services;
    const count = (says: string) => ({ id: "count", title: "Count", source: `defineView({ title: "Count", when: () => true, build: () => text("${says}") })`, enabled: true });
    await session.saveTool(count("old"));
    // The pane looks up the tab it showed last; the newer view is on its way in when it knows.
    let known = () => {};
    store.get = () => new Promise((ok) => { known = () => ok(undefined); });
    const value = pane([1]);
    const Live = () => {
      const [rev, setRev] = useState(0);
      useEffect(() => session.onToolsChange(() => setRev((n) => n + 1)), []);
      return <Pane pane={value} index={0} count={1} services={services} rev={rev} onInspect={noop} onPin={noop} onClose={noop} onCloseOthers={noop} />;
    };
    current = mount(<Live />);
    // Not in `act`, which draws nothing until its end: here the pane draws while the newer view is still starting.
    let ready = () => {};
    const wait = new Promise<void>((ok) => { ready = ok; }), run = Interpreter.prototype.run;
    const slow = vi.spyOn(Interpreter.prototype, "run").mockImplementation(async function (this: Interpreter, ...a) { await wait; return run.apply(this, a); });
    known();
    const adopted = session.adoptTool("count", count("new"));
    await new Promise((r) => setTimeout(r, 60));
    ready();
    await adopted;
    slow.mockRestore();
    await settle();
    expect(session.listTools()[0]).toMatchObject({ enabled: true, error: undefined });
    expect(current.q(".mo-panel")!.textContent).toBe("new");
  });
});

describe("default tab", () => {
  it("is the first view a person wrote, else Raw", () => {
    const session = new Session();
    expect(defaultView(session.views.viewsFor([1]), undefined)!.id).toBe(RAW_ID);
    expect(defaultView(session.views.viewsFor([{ a: 1 }, { a: 2 }]), undefined)!.title).toBe("Table");
    session.views.add({ id: "tool:mine", title: "Mine", priority: 1, origin: "tool", when: () => true, build: () => ({ kind: "text", text: "mine" }) });
    expect(defaultView(session.views.viewsFor([1]), undefined)!.title).toBe("Mine");
  });

  it("a remembered choice wins, per type of object", async () => {
    const { services, store } = fakeServices();
    services.session.views.add({ id: "tool:mine", title: "Mine", priority: 1, origin: "tool", when: () => true, build: () => ({ kind: "text", text: "mine" }) });
    showPane(services, [{ a: 1 }]);
    await settle();
    expect(selectedTab()).toBe("Mine");

    click(current!.byText('[role="tab"]', "Table"));
    await settle();
    expect(selectedTab()).toBe("Table");
    expect(store.data.get("pref:tab:Array")).toBe("Table");

    current!.unmount();
    showPane(services, [{ b: 2 }]);
    await settle();
    expect(selectedTab()).toBe("Table");
    current!.unmount();
    showPane(services, { not: "an array" });
    await settle();
    expect(selectedTab()).toBe("Mine");
  });
});

describe("pane head and tabs", () => {
  it("a pane shows at most five view tabs and the rest under More views", async () => {
    const { services, store } = fakeServices();
    for (const n of [1, 2, 3, 4]) services.session.views.add({ id: `tool:v${n}`, title: `View ${n}`, priority: n, origin: "tool", when: () => true, build: () => ({ kind: "text", text: `v${n}` }) });
    const all = services.session.views.viewsFor([{ a: 1 }]).map((v) => v.title);
    expect(all.length).toBeGreaterThanOrEqual(8);
    showPane(services, [{ a: 1 }]);
    await settle();
    const tabs = () => must(current).qa('[role="tab"]').map((t) => t.textContent);
    expect(tabs().length).toBeLessThanOrEqual(5);
    const hidden = all.filter((t) => !tabs().includes(t));
    expect(hidden.length).toBeGreaterThan(0);
    const pick = must(hidden[hidden.length - 1], "a folded view");
    click(must(current).q(`button[aria-label="${hidden.length} more views"]`));
    click(menuItem(pick));
    await settle();
    expect(selectedTab()).toBe(pick);
    expect(tabs()).toContain(pick);
    expect(tabs().length).toBeLessThanOrEqual(5);
    expect(store.data.get("pref:tab:Array")).toBe(pick);
  });

  it("Close other panes is in the pane's More with 2+ panes", async () => {
    const { services } = fakeServices();
    let closedOthers = 0;
    const show = (count: number) => {
      current = mount(<Pane pane={pane([1])} index={0} count={count} services={services} rev={0} onInspect={noop} onPin={noop} onClose={noop} onCloseOthers={() => { closedOthers++; }} />);
    };
    show(1);
    await settle();
    click(must(current).q('.mo-pane-head button[aria-label="More"]'));
    expect(menuItem("Keep this pane open")).not.toBeUndefined();
    expect(menuItem("Close other panes")).toBeUndefined();
    must(current).unmount();
    show(2);
    await settle();
    click(must(current).q('.mo-pane-head button[aria-label="More"]'));
    click(menuItem("Close other panes"));
    expect(closedOthers).toBe(1);
    expect(must(current).q('.mo-pane-head button[aria-label="Close pane"]')).not.toBeNull();
  });
});

describe("a view that fails", () => {
  it("shows Raw with a message and switches the tool off", async () => {
    const { services } = fakeServices();
    await services.session.saveTool({ id: "bad", title: "Bad", enabled: true, source: 'defineView({ title: "Bad", build: (v) => v.nope.deeper })' });
    showPane(services, [1]);
    await settle();
    expect(current!.q('[aria-live="assertive"]')!.textContent).toMatch(/The view “Bad” failed and is turned off: .*deeper.*\. You can change it in Tools\./);
    expect(selectedTab()).toBe("Raw");
    expect(current!.q('[role="treegrid"]')).not.toBeNull();
    expect(services.session.listTools()[0].enabled).toBe(false);
    expect(services.session.listTools()[0].error).toContain("deeper");
  });
  it("names it over the tab that took its place, until it is mended", async () => {
    const { services } = fakeServices(), source = 'defineView({ title: "Bad", build: (v) => v.nope.deeper })';
    await services.session.saveTool({ id: "bad", title: "Bad", enabled: true, source });
    await services.session.run("const rows = [{ a: 1 }, { a: 2 }];");
    current = mount(<App services={services} />);
    const ui = current;
    await settle();
    await act(async () => { const ta = must(ui.q("textarea")) as HTMLTextAreaElement; ta.value = "inspect(rows)"; ta.dispatchEvent(new Event("input", { bubbles: true })); });
    click(ui.byText("button", "Run"));
    await vi.waitFor(async () => { await settle(); expect(ui.q(".mo-dock")?.textContent).toContain("The view “Bad” failed and is turned off"); });
    expect(ui.q('.mo-dock [role="tab"][aria-selected="true"]')?.textContent).toBe("Table");
    expect(ui.q(".mo-dock")?.textContent).not.toContain("Showing Raw");
    await act(async () => { await services.session.saveTool({ id: "bad", title: "Bad", enabled: true, source: source.replace("v.nope.deeper", "text('fine')") }); });
    await settle();
    expect(ui.q(".mo-dock")?.textContent).not.toContain("turned off");
    expect(ui.q('.mo-dock [role="tab"][aria-selected="true"]')?.textContent).toBe("Bad");
  });
});
