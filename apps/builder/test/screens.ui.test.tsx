// @vitest-environment happy-dom
// Screens by hand (docs/design/builder-screens.md): the panel beside the app, from the pictures to Keep, and the ways to it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { composeApp } from "../src/core/ready/compose";
import { SPECS } from "../src/core/ready/specs";
import { readScreens } from "../src/core/screensRead";
import { ScreenPanel, type ScreensAt, type StageScreens } from "../src/ui/ScreenPanel";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });
const wait = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const button = (name: string) => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name || b.textContent?.trim().startsWith(name)) as HTMLButtonElement;
const press = async (name: string) => { const b = button(name); if (!b) throw new Error(`No "${name}"`); await act(async () => { b.click(); }); await wait(); };
const kind = (name: string) => [...root.querySelectorAll<HTMLElement>(".bd-screens-kind")].find((l) => l.textContent?.startsWith(name)) as HTMLElement;
const choose = async (name: string) => { await act(async () => { (kind(name).querySelector("input") as HTMLInputElement).click(); }); await wait(); };
const labelled = (label: string) => [...root.querySelectorAll("label")].find((l) => l.querySelector(".lbl")?.textContent === label)?.querySelector<HTMLInputElement | HTMLSelectElement>("input, select");
const set = async (label: string, v: string) => {
  const el = labelled(label);
  if (!el) throw new Error(`No "${label}"`);
  await act(async () => { el.value = el instanceof HTMLSelectElement ? [...el.options].find((o) => o.textContent === v)?.value ?? "?" : v; el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true })); });
  await wait();
};
const names = () => [...root.querySelectorAll(".bd-screens-row b")].map((b) => b.textContent);

const pageOf = (id: string) => composeApp(SPECS.find((s) => s.id === id) as (typeof SPECS)[number]).html;
const open = async (start: ScreensAt = {}, id = "tracker", over: Partial<StageScreens> = {}) => {
  const got = { onKeep: vi.fn(), show: vi.fn(), look: vi.fn(), dirty: vi.fn(), onFields: vi.fn(), onClose: vi.fn(), onAsk: vi.fn() };
  const screens: StageScreens = { html: pageOf(id), onKeep: async () => {}, onAsk: got.onAsk, ...over };
  await act(async () => { render(<ScreenPanel screens={screens} start={start} nudge={0} show={got.show} look={got.look} dirty={got.dirty} onKeep={got.onKeep} onFields={got.onFields} onClose={got.onClose} />, root); });
  await wait();
  return got;
};

describe("a new screen", () => {
  it("is picked by its picture, shows on the app at once, and is kept as one step", async () => {
    const got = await open({ add: true });
    expect(root.querySelector("h2")?.textContent).toBe("New screen");
    expect(button("Keep").disabled).toBe(true);
    await choose("Board");
    expect((labelled("Name") as HTMLInputElement).value).toBe("Board: projects");
    await choose("List");
    await set("Which projects", "By Status");
    expect((labelled("Name") as HTMLInputElement).value).toBe("Planned");
    await wait(300);
    const [page, name] = got.show.mock.lastCall as [string, string];
    expect(name).toBe("Planned");
    expect(readScreens(page)?.screens.at(-1)).toMatchObject({ name: "Planned", shows: { kind: "list", by: "status", only: ["Planned"] } });
    expect(got.dirty).toHaveBeenLastCalledWith(true);
    await press("Keep");
    expect(got.onKeep).toHaveBeenCalledWith(page, "Change its screens: add Planned, projects whose Status is Planned");
    expect(got.onClose).toHaveBeenCalled();
  });
  it("keeps the name a person typed, and says what is wrong with one", async () => {
    await open({ add: true });
    await choose("Calendar");
    await set("Name", "Our dates");
    await choose("Coming up");
    expect((labelled("Name") as HTMLInputElement).value).toBe("Our dates");
    await set("Name", "Board");
    expect(root.querySelector("[role=alert]")?.textContent).toMatch(/Two screens are called/);
    expect(button("Keep").disabled).toBe(true);
  });
  it("says what a kind needs that the app does not have, with the way to Fields", async () => {
    const got = await open({ add: true }, "stock");
    expect(kind("Calendar").textContent).toBe("CalendarNeeds a date");
    expect((kind("Board").querySelector("input") as HTMLInputElement).disabled).toBe(true);
    expect((kind("List").querySelector("input") as HTMLInputElement).disabled).toBe(false);
    await press("Add a field for it");
    expect(got.onFields).toHaveBeenCalled();
  });
});

describe("the screens that are there", () => {
  it("move and go from the list, with the keyboard left on what moved", async () => {
    const got = await open();
    expect(names()).toEqual(["Board", "Projects", "This week"]);
    const row = root.querySelector(".bd-screens-row") as HTMLElement;
    row.focus();
    await act(async () => { row.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true, cancelable: true })); });
    expect(names()).toEqual(["Projects", "Board", "This week"]);
    expect(document.activeElement?.textContent).toContain("Board");
    await press("More for Projects");
    await press("Remove");
    await press("More for This week");
    await press("Remove");
    expect(names()).toEqual(["Board"]);
    await press("More for Board");
    expect(button("Remove").getAttribute("aria-disabled") ?? String(button("Remove").disabled)).toBe("true");
    await wait(300);
    expect(readScreens(got.show.mock.lastCall?.[0] as string)?.screens.map((s) => s.name)).toEqual(["Board"]);
  });
  it("open in the app, are renamed, and say when the rest is asked for", async () => {
    const got = await open({ name: "This week" });
    expect(got.look).toHaveBeenCalledWith("This week");
    expect(root.textContent).toContain("What it shows came with the app.");
    await press("Ask");
    expect(got.onAsk).toHaveBeenCalledWith("On the This week screen, ");
    await set("Name", "Soon");
    await press("Cancel");
    expect(got.show).toHaveBeenLastCalledWith(null);
    expect(got.onKeep).not.toHaveBeenCalled();
  });
  it("wait while a change runs", async () => {
    await open({ add: true }, "tracker", { busy: true });
    await choose("List");
    expect(button("Keep").disabled).toBe(true);
    expect(root.textContent).toContain("Keep waits until");
  });
});
