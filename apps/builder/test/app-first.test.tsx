// @vitest-environment happy-dom
// App first (docs/design/builder-no-code.md): the app's screens in pictures and on a map, and the box to ask under the app.
import { Window } from "happy-dom";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_SCREENS, MAX_SHOT, aboutScreen, bootShots, bootViews, readShot, readViews, screenLinks, screenTabs, screensSeen } from "../src/core/screens";
import type { Turn } from "../src/core/types";
import { AppHero, heroPictures } from "../src/ui/AppHero";
import { ScreenMap, ScreenRail, linkPath } from "../src/ui/ScreenPictures";
import { Thread, type ThreadProps } from "../src/ui/Thread";

const tables = {
  companies: { one: "company", many: "companies", title: "name", fields: { name: "text!" } },
  deals: { one: "deal", title: "name", fields: { name: "text!", company: "link: companies" } },
  contacts: { one: "contact", title: "name", fields: { name: "text!", company: "link: companies" } },
};
const CRM = `<!doctype html><html><head><title>CRM</title><script type="application/json" data-mini-tables>${JSON.stringify(tables)}</script></head><body><h1>CRM</h1><script>mini.table("deals").all();</script></body></html>`;

/** A page with tabs that open its screens, as the prompt asks for them. */
const PAGE = `<h1>Customers</h1><nav class="view-tabs" role="tablist">
  <button role="tab" aria-selected="true">Deals</button><button role="tab" aria-selected="false">Companies</button><button role="tab" aria-selected="false" hidden>Hidden</button></nav>
  <section data-tab="Deals"><input id="q" type="text"><input id="pin" type="password"><input id="tick" type="checkbox"></section><section data-tab="Companies" hidden>Northwind</section>`;
function pageOf(html = PAGE) {
  const win = new Window({ url: "about:blank" });
  win.document.body.innerHTML = html;
  const doc = win.document as unknown as Document;
  for (const t of Array.from(doc.querySelectorAll<HTMLElement>("[role=tab]"))) {
    t.addEventListener("click", () => {
      for (const o of Array.from(doc.querySelectorAll("[role=tab]"))) o.setAttribute("aria-selected", String(o === t));
      for (const s of Array.from(doc.querySelectorAll<HTMLElement>("[data-tab]"))) s.hidden = s.dataset.tab !== t.textContent;
    });
  }
  const said: Record<string, unknown>[] = [];
  const parent = { postMessage: (m: { payload: string; channel: string }) => { said.push({ ...JSON.parse(m.payload), channel: m.channel }); } };
  Object.defineProperty(win, "parent", { value: parent, configurable: true });
  return { win: win as unknown as globalThis.Window, doc, said, parent };
}
const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms));

describe("the app's screens", () => {
  it("reads the list only when it is well formed, and keeps it short", () => {
    expect(readViews({ type: "views", names: ["Deals", "Companies"], at: 1 })).toEqual({ names: ["Deals", "Companies"], at: 1 });
    expect(readViews({ type: "views", names: "Deals", at: 0 })).toBeNull();
    expect(readViews({ type: "ready" })).toBeNull();
    expect(readViews({ type: "views", names: Array.from({ length: 40 }, (_, i) => `S${i}`), at: 0 })?.names.length).toBeLessThanOrEqual(MAX_SCREENS);
  });

  it("refuses a picture that is not one, or too big", () => {
    expect(readShot({ type: "shot", at: 0, name: "Deals", html: "<p>x</p>" })).toMatchObject({ at: 0, name: "Deals", html: "<p>x</p>" });
    expect(readShot({ type: "shot", at: -1, name: "Deals", html: "x" })).toBeNull();
    expect(readShot({ type: "shot", at: 0, name: "Deals", html: "x".repeat(MAX_SHOT + 1) })).toBeNull();
    expect(readShot(null)).toBeNull();
  });

  it("finds the tabs of the app's own list, never one in a dialog, and none for an app with one screen", () => {
    const { doc } = pageOf();
    expect(screenTabs(doc, 12).map((t) => t.textContent)).toEqual(["Deals", "Companies"]);
    const dialog = pageOf(`<dialog><div role="tablist"><button role="tab">A</button><button role="tab">B</button></div></dialog>`);
    expect(screenTabs(dialog.doc, 12)).toEqual([]);
    expect(screenTabs(pageOf(`<div role="tablist"><button role="tab">Only</button></div>`).doc, 12)).toEqual([]);
  });

  it("says what a screen is for in the plan's words, without where it is reached", () => {
    const plan = [{ name: "Deals", about: "Every open deal by stage, the first tab" }, { name: "Company list", about: "Who they are, from the tabs" }];
    expect(aboutScreen("Deals", plan)).toBe("Every open deal by stage");
    expect(aboutScreen("Settings", plan)).toBe("");
  });

  it("goes by the names on the tabs, and says what each is for by its place when the plan calls it something else", () => {
    const planned = [{ name: "Week", about: "Who is away" }, { name: "People", about: "Each person" }, { name: "All", about: "Every booking" }];
    expect(screensSeen(planned, ["This week", "People", "All time off"])).toEqual([
      { name: "This week", about: "Who is away" }, { name: "People", about: "Each person" }, { name: "All time off", about: "Every booking" },
    ]);
    // Another number of tabs than planned: only a name that matches says anything.
    expect(screensSeen(planned, ["This week", "People"])).toEqual([{ name: "This week", about: "" }, { name: "People", about: "Each person" }]);
    expect(screensSeen(planned, [])).toEqual(planned);
  });

  it("joins only the screens whose records belong together, once each", () => {
    expect(screenLinks(["Deals", "Companies", "Contacts", "Report"], CRM)).toEqual([{ from: 0, to: 1, word: "company" }, { from: 2, to: 1, word: "company" }]);
    expect(screenLinks(["Deals", "Report"], CRM)).toEqual([]);
    expect(screenLinks(["Deals", "Companies"], "<h1>No lists</h1>")).toEqual([]);
  });
});

describe("inside the app's frame", () => {
  // Both run from their source text in the frame, so anything they closed over would be missing there.
  const alone = <T,>(f: T): T => new Function(`return (${String(f)})`)() as T;

  it("tells which screens there are, and opens one by pressing the app's own tab", async () => {
    const { win, doc, said, parent } = pageOf();
    alone(bootViews)(win, { channel: "c", max: 12, nameMax: 40 }, alone(screenTabs));
    await settle();
    expect(said.at(-1)).toEqual({ type: "views", names: ["Deals", "Companies"], at: 0, channel: "c" });
    const send = (data: unknown, source: unknown = parent) => {
      const e = new (win as unknown as { Event: typeof Event }).Event("message");
      Object.assign(e, { data });
      Object.defineProperty(e, "source", { value: source });
      win.dispatchEvent(e);
    };
    send({ mini_preview_cmd: 1, channel: "other", type: "view", name: "Companies" });
    send({ mini_preview_cmd: 1, channel: "c", type: "view", name: "Companies" }, {});
    await settle();
    expect(doc.querySelector("[aria-selected=true]")?.textContent).toBe("Deals");
    send({ mini_preview_cmd: 1, channel: "c", type: "view", name: "Companies" });
    await settle();
    expect(said.at(-1)).toMatchObject({ names: ["Deals", "Companies"], at: 1 });
  });

  it("sends one picture for each screen, with what is in the fields but never a password", async () => {
    const { win, doc, said } = pageOf();
    (doc.querySelector("#q") as HTMLInputElement).value = "north";
    (doc.querySelector("#pin") as HTMLInputElement).value = "hunter2";
    (doc.querySelector("#tick") as HTMLInputElement).checked = true;
    alone(bootShots)(win, { channel: "c", max: 12, nameMax: 40, settle: 0, wait: 0 }, alone(screenTabs));
    await settle(120);
    const shots = said.filter((m) => m.type === "shot");
    expect(shots.map((m) => [m.at, m.name])).toEqual([[0, "Deals"], [1, "Companies"]]);
    expect(said.at(-1)?.type).toBe("shots-done");
    expect(String(shots[0]?.html)).toContain('value="north"');
    expect(String(shots[0]?.html)).toMatch(/id="tick"[^>]*checked/);
    expect(said.map((m) => String(m.html)).join()).not.toContain("hunter2");
  });
});

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); });
const named = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);

describe("the list and the map", () => {
  const pictures = [{ name: "Deals", doc: "<p>Deals</p>" }];

  it("shows each screen with its name, marks the open one, and lets nothing in a picture run", () => {
    const onOpen = vi.fn();
    act(() => { render(h(ScreenRail, { names: ["Deals", "Companies"], at: 0, pictures, onOpen, onAdd: vi.fn() }), root); });
    expect(root.querySelector("nav")?.getAttribute("aria-labelledby")).toBe("bd-rail-h");
    expect(named("Deals")?.getAttribute("aria-current")).toBe("page");
    const frames = [...root.querySelectorAll("iframe")];
    expect(frames).toHaveLength(1);
    expect(frames[0]?.getAttribute("sandbox")).toBe("");
    expect(frames[0]?.closest("[aria-hidden=true]")).not.toBeNull();
    act(() => { named("Companies")?.click(); });
    expect(onOpen).toHaveBeenCalledWith("Companies");
  });

  it("opens a screen, starts an ask about one, and adds to what the app keeps", () => {
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000);
    const on = { onOpen: vi.fn(), onChange: vi.fn(), onAdd: vi.fn(), onKeep: vi.fn() };
    act(() => {
      render(h(ScreenMap, { screens: [{ name: "Deals", about: "By stage" }, { name: "Companies", about: "" }], at: 1, pictures, links: [{ from: 0, to: 1, word: "company" }],
        keeps: [{ name: "Deals", fields: "name, value" }] as never, ...on }), root);
    });
    expect(named("Open Companies")?.getAttribute("aria-current")).toBe("page");
    act(() => { named("Open Deals")?.click(); named("Change Deals")?.click(); named("Add a screen")?.click(); });
    act(() => { root.querySelector<HTMLButtonElement>(".bd-map-keep")?.click(); });
    expect(on.onOpen).toHaveBeenCalledWith("Deals");
    expect(on.onChange).toHaveBeenCalledWith("Deals");
    expect(on.onAdd).toHaveBeenCalledOnce();
    expect(on.onKeep).toHaveBeenCalledWith("Deals");
    expect(root.querySelector(".bd-map-word")?.textContent).toBe("company");
    width.mockRestore();
  });

  it("draws a line side to side between neighbours, and from under the words to the next row", () => {
    const a = { left: 0, top: 0, width: 100, height: 60, foot: 90 };
    expect(linkPath(a, { left: 200, top: 0, width: 100, height: 60 })).toMatchObject({ x: 150, y: 30 });
    expect(linkPath(a, { left: 0, top: 120, width: 100, height: 60 }).d.startsWith("M50 90")).toBe(true);
  });
});

describe("the app on top of Publish and About this app", () => {
  const face = { glyph: "", letters: "CL", colour: "teal" };
  const three = ["Deals", "Companies", "Contacts", "Report"].map((name) => ({ name, doc: `<p>${name}</p>` }));

  it("puts the open screen in front and at most two behind it", () => {
    expect(heroPictures(three, 1)).toEqual({ front: three[1], behind: [three[0], three[2]] });
    expect(heroPictures(three, -1).front).toBe(three[0]);
    expect(heroPictures([], 0)).toEqual({ behind: [] });
  });

  it("is a look only, keeps its place while pictures are on their way, and has none where there are none", () => {
    const frames = () => [...root.querySelectorAll("iframe")];
    act(() => { render(h(AppHero, { face, pictures: three, at: 0, children: "Name" }), root); });
    expect(frames().map((f) => f.getAttribute("sandbox"))).toEqual(["", "", ""]);
    expect(root.querySelector(".bd-hero-band")?.getAttribute("aria-hidden")).toBe("true");
    act(() => { render(h(AppHero, { face, pictures: [], children: "Name" }), root); });
    expect(root.querySelector(".bd-hero-band")).not.toBeNull();
    expect(frames()).toHaveLength(0);
    act(() => { render(h(AppHero, { face, children: "Name" }), root); });
    expect(root.querySelector(".bd-hero-band")).toBeNull();
  });
});

describe("the box under the app", () => {
  const turn = (id: string, over: Partial<Turn> = {}): Turn => ({ id, at: 1, ask: `ask ${id}`, say: `Did ${id}.`, sha: `sha-${id}`, status: "done", fixes: 0, added: [], ...over });
  const show = (over: Partial<ThreadProps> = {}) => act(() => { render(h(Thread, { turns: [turn("a"), turn("b")], head: 1, onSend: vi.fn(), onStop: vi.fn(), docked: true, ...over }), root); });
  const isOpen = () => root.querySelector(".bd-docked")?.getAttribute("data-open") === "true";
  const area = () => root.querySelector<HTMLTextAreaElement>("textarea") as HTMLTextAreaElement;
  const key = (k: string) => act(() => { area().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });

  it("rests as one line, opens for the person with the newest version, and Escape closes it", () => {
    show();
    expect(isOpen()).toBe(false);
    act(() => { area().focus(); });
    expect(isOpen()).toBe(true);
    expect(root.querySelector(".bd-dock-turn")?.textContent).toContain("Did b.");
    expect(root.querySelector(".bd-dock-turn")?.getAttribute("aria-label")).toBe("Version 2, on screen");
    key("Escape");
    expect(isOpen()).toBe(false);
  });

  it("stays open while there are words in it, while a change runs and when one failed", () => {
    show();
    act(() => { area().focus(); area().value = "Add a total"; area().dispatchEvent(new Event("input", { bubbles: true })); });
    key("Escape");
    expect(isOpen()).toBe(true);
    act(() => { area().value = ""; area().dispatchEvent(new Event("input", { bubbles: true })); });
    act(() => { area().blur(); });
    expect(isOpen()).toBe(false);
    show({ running: { ask: "Add a total", progress: "Writing the change" } as ThreadProps["running"] });
    expect(isOpen()).toBe(true);
    show({ turns: [turn("a"), turn("b", { status: "failed" })] });
    expect(isOpen()).toBe(true);
  });

  it("opens for a new version until the person goes back to the app", () => {
    show();
    show({ turns: [turn("a"), turn("b"), turn("c")], head: 2 });
    expect(isOpen()).toBe(true);
    act(() => { named("Back to the app")?.click(); });
    expect(isOpen()).toBe(false);
  });
});
