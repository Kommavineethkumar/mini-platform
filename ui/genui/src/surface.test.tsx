// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ActionMessage, type ComponentDef, createSurfaceStore, type Json, type JsonObject, Surface, type SurfaceStore } from "./index";

let host: HTMLElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
});
afterEach(() => {
  render(null, host);
  host.remove();
});

const msg = (kind: string, body: Json) => ({ version: "1.0", [kind]: body });

/** A store holding surface "s" with these components, drawn into `host`. */
function show(components: ComponentDef[], dataModel: JsonObject = {}, onAction?: (m: ActionMessage) => void): SurfaceStore {
  const store = createSurfaceStore();
  expect(store.apply(msg("createSurface", { surfaceId: "s", components, dataModel }))).toEqual({ ok: true, surfaceId: "s" });
  act(() => render(<Surface store={store} surfaceId="s" onAction={onAction} />, host));
  return store;
}

function type(input: HTMLInputElement, value: string) {
  act(() => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const press = (el: Element | null | undefined) => act(() => (el as HTMLElement).click());
const button = (name: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === name);

describe("<Surface>", () => {
  it("draws layout and content with kit components", () => {
    show([
      { id: "root", component: "Column", children: ["head", "row", "card", "div", "metric", "progress", "table", "list"] },
      { id: "head", component: "Heading", text: "Trip", level: 1 },
      { id: "row", component: "Row", children: ["badge", "note"], justify: "between" },
      { id: "badge", component: "Badge", text: "New", kind: "ok" },
      { id: "note", component: "Text", text: "Leaves at nine", variant: "muted" },
      { id: "card", component: "Card", child: "inside" },
      { id: "inside", component: "Text", text: "In a card" },
      { id: "div", component: "Divider" },
      { id: "metric", component: "Metric", value: 42, unit: "km", label: "Distance" },
      { id: "progress", component: "Progress", value: 3, max: 4, label: "Packed" },
      { id: "table", component: "Table", columns: [{ key: "city", title: "City" }, { key: "nights", title: "Nights", align: "right" }], rows: { "@path": "/stops" } },
      { id: "list", component: "List", items: ["Passport", { title: "Tickets", sub: "Printed", meta: "2" }] },
    ], { stops: [{ city: "Oslo", nights: 2 }, { city: "Bergen", nights: 1 }] });

    expect(host.querySelector("[data-surface='s'] h2")?.textContent).toBe("Trip");
    expect(host.textContent).toContain("New");
    expect(host.querySelector("p")?.textContent).toBe("Leaves at nine");
    expect(host.textContent).toContain("In a card");
    expect(host.querySelector("hr")).not.toBeNull();
    expect(host.textContent).toContain("42 km");
    expect(host.textContent).toContain("Distance");
    const bar = host.querySelector("[role='progressbar']");
    expect(bar?.getAttribute("aria-valuenow")).toBe("75");
    expect(bar?.getAttribute("aria-label")).toBe("Packed");
    expect([...host.querySelectorAll("th")].map((th) => th.textContent)).toEqual(["City", "Nights"]);
    expect([...host.querySelectorAll("tbody tr")].map((tr) => [...tr.querySelectorAll("td")].map((td) => td.textContent))).toEqual([["Oslo", "2"], ["Bergen", "1"]]);
    expect([...host.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["Passport", "TicketsPrinted2"]);
  });

  it("draws nothing for a surface that does not exist or has no root yet, then draws it once it does", () => {
    const store = createSurfaceStore();
    act(() => render(<Surface store={store} surfaceId="s" />, host));
    expect(host.innerHTML).toBe("");
    act(() => void store.apply(msg("createSurface", { surfaceId: "s" })));
    expect(host.innerHTML).toBe("");
    act(() => void store.apply(msg("updateComponents", { surfaceId: "s", components: [{ id: "root", component: "Text", text: "Here" }] })));
    expect(host.textContent).toBe("Here");
    act(() => void store.apply(msg("deleteSurface", { surfaceId: "s" })));
    expect(host.innerHTML).toBe("");
  });

  it("redraws a bound value when the agent updates the data model", () => {
    const store = show([{ id: "root", component: "Text", text: { "@path": "/status" } }], { status: "Waiting" });
    expect(host.textContent).toBe("Waiting");
    act(() => void store.apply(msg("updateDataModel", { surfaceId: "s", path: "/status", value: "Done" })));
    expect(host.textContent).toBe("Done");
  });

  it("keeps what is on screen when an update is refused", () => {
    const store = show([{ id: "root", component: "Text", text: "Before" }]);
    let ok = true;
    act(() => {
      ok = store.apply(msg("updateComponents", { surfaceId: "s", components: [{ id: "root", component: "Column", children: ["missing"] }] })).ok;
    });
    expect(ok).toBe(false);
    expect(host.textContent).toBe("Before");
  });

  it("writes what is typed into the data model, and an action pressed afterwards carries it", () => {
    const onAction = vi.fn();
    const store = show([
      { id: "root", component: "Column", children: ["name", "echo", "send"] },
      { id: "name", component: "TextField", label: "Name", value: { "@path": "/form/name" }, placeholder: "Your name" },
      { id: "echo", component: "Text", text: { "@path": "/form/name" } },
      { id: "send", component: "Button", label: "Send", kind: "primary", action: { event: { name: "submit", context: { name: { "@path": "/form/name" }, source: "form", missing: { "@path": "/nope" } } } } },
    ], { form: { name: "Ada" } }, onAction);

    const input = host.querySelector("input") as HTMLInputElement;
    expect(input.value).toBe("Ada");
    expect(host.querySelector("label")?.textContent).toBe("Name");
    type(input, "Grace");
    expect(store.get("s")?.dataModel).toEqual({ form: { name: "Grace" } });
    expect(host.querySelector("p")?.textContent).toBe("Grace");
    expect((host.querySelector("input") as HTMLInputElement).value).toBe("Grace");

    press(button("Send"));
    expect(onAction).toHaveBeenCalledTimes(1);
    const sent: ActionMessage = onAction.mock.calls[0][0];
    expect(sent).toEqual({
      version: "1.0",
      action: { name: "submit", surfaceId: "s", sourceComponentId: "send", timestamp: sent.action.timestamp, context: { name: "Grace", source: "form", missing: null } },
    });
    expect(new Date(sent.action.timestamp).toISOString()).toBe(sent.action.timestamp);
  });

  it("binds a field whose path has no value yet", () => {
    const store = show([{ id: "root", component: "TextField", label: "City", value: { "@path": "/city" } }]);
    const input = host.querySelector("input") as HTMLInputElement;
    expect(input.value).toBe("");
    type(input, "Oslo");
    expect(store.get("s")?.dataModel).toEqual({ city: "Oslo" });
  });

  it("binds Select, Checkbox and Switch two-way", () => {
    const store = show([
      { id: "root", component: "Column", children: ["size", "agree", "alerts"] },
      { id: "size", component: "Select", label: "Size", value: { "@path": "/size" }, options: { "@path": "/sizes" } },
      { id: "agree", component: "Checkbox", label: "Agree", value: { "@path": "/agree" } },
      { id: "alerts", component: "Switch", label: "Alerts", value: { "@path": "/alerts" } },
    ], { size: "m", sizes: [{ value: "s", label: "Small" }, { value: "m", label: "Medium" }], alerts: true });

    const select = host.querySelector("select") as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual(["Small", "Medium"]);
    expect(select.value).toBe("m");
    act(() => {
      select.value = "s";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const box = host.querySelector("input[type='checkbox']") as HTMLInputElement;
    expect(box.checked).toBe(false);
    press(box);
    const toggle = host.querySelector("[role='switch']");
    expect(toggle?.getAttribute("aria-checked")).toBe("true");
    expect(toggle?.getAttribute("aria-label")).toBe("Alerts");
    press(toggle);

    expect(store.get("s")?.dataModel).toMatchObject({ size: "s", agree: true, alerts: false });
    expect(host.querySelector("[role='switch']")?.getAttribute("aria-checked")).toBe("false");
    expect((host.querySelector("input[type='checkbox']") as HTMLInputElement).checked).toBe(true);
  });

  it("does not fire a disabled button, and follows the bound flag", () => {
    const onAction = vi.fn();
    const store = show([{ id: "root", component: "Button", label: "Go", action: { event: { name: "go" } }, disabled: { "@path": "/busy" } }], { busy: true }, onAction);
    expect(button("Go")?.disabled).toBe(true);
    press(button("Go"));
    expect(onAction).not.toHaveBeenCalled();
    act(() => void store.apply(msg("updateDataModel", { surfaceId: "s", path: "/busy", value: false })));
    press(button("Go"));
    expect(onAction.mock.calls[0][0].action).toMatchObject({ name: "go", sourceComponentId: "root", context: {} });
  });

  it("shows model-supplied markup as text: no element, image or link comes from it", () => {
    const markup = '<img src="https://example.com/x.png" onerror="alert(1)"><a href="https://example.com">go</a><script>1</script>';
    show([
      { id: "root", component: "Column", children: ["t", "h", "b", "m", "l", "tb", "btn", "f"] },
      { id: "t", component: "Text", text: markup },
      { id: "h", component: "Heading", text: markup },
      { id: "b", component: "Badge", text: markup },
      { id: "m", component: "Metric", value: markup, label: markup, unit: markup },
      { id: "l", component: "List", items: [markup, { title: markup, sub: markup, meta: markup }] },
      { id: "tb", component: "Table", columns: [{ key: "c", title: markup }], rows: [{ c: markup }] },
      { id: "btn", component: "Button", label: markup, action: { event: { name: "go" } } },
      { id: "f", component: "TextField", label: markup, value: { "@path": "/v" }, placeholder: markup },
    ], { v: markup });
    expect(host.querySelectorAll("img, a, script, iframe, video, audio, object, embed, link, [href], [src], [srcset], [onerror]")).toHaveLength(0);
    expect(host.querySelector("p")?.textContent).toBe(markup);
    expect(host.querySelector("td")?.textContent).toBe(markup);
  });
});
