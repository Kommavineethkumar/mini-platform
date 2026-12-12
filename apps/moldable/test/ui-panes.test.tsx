// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { Session } from "../src/core/session";
import { RAW_ID } from "../src/core/views";
import { defaultView, Pane } from "../src/ui/Pane";
import { MAX_PANES, pushPane, type PaneState } from "../src/ui/panes";
import { click, fakeServices, mount, settle } from "./ui-helpers";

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
    panes[2]!.pinned = true;
    expect(pushPane(panes, "d", "D", 0).map((p) => p.label)).toEqual(["A", "C", "D"]);
    expect(pushPane(panes, "d", "D", 1).map((p) => p.label)).toEqual(["A", "B", "C", "D"]);
  });

  it("opening from a surface replaces every unpinned pane", () => {
    const panes = pushPane(pushPane([], "a", "A"), "b", "B", 0);
    panes[0]!.pinned = true;
    expect(pushPane(panes, "c", "C").map((p) => p.label)).toEqual(["A", "C"]);
  });

  it("never holds more than the maximum; the oldest unpinned pane drops", () => {
    let panes: PaneState[] = [];
    for (let i = 0; i < MAX_PANES + 3; i++) panes = pushPane(panes, i, `P${i}`, i - 1);
    expect(panes).toHaveLength(MAX_PANES);
    expect(panes[0]!.label).toBe("P3");
    expect(panes[MAX_PANES - 1]!.label).toBe(`P${MAX_PANES + 2}`);
  });

  it("labels a pane with a preview of the value when no label is given", () => {
    expect(pushPane([], [1, 2, 3])[0]!.label).toBe("Array(3)");
  });
});

describe("default tab", () => {
  it("is the first view a person wrote, else Raw", () => {
    const session = new Session();
    expect(defaultView(session.views.viewsFor([1]), undefined)!.id).toBe(RAW_ID);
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

describe("a view that fails", () => {
  it("shows Raw with a message and switches the tool off", async () => {
    const { services } = fakeServices();
    await services.session.saveTool({ id: "bad", title: "Bad", enabled: true, source: 'defineView({ title: "Bad", build: (v) => v.nope.deeper })' });
    showPane(services, [1]);
    await settle();
    expect(current!.q('[aria-live="assertive"]')!.textContent).toContain("This view failed. Showing Raw instead.");
    expect(selectedTab()).toBe("Raw");
    expect(current!.q('[role="treegrid"]')).not.toBeNull();
    expect(services.session.listTools()[0]!.enabled).toBe(false);
    expect(services.session.listTools()[0]!.error).toContain("deeper");
  });
});
