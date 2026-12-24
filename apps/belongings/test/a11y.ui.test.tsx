// @vitest-environment happy-dom
// What a screen reader is told in the view: lists that say they are lists, facts without the drawn dots, errors that belong to
// their field, and one short line for what happens without the focus moving.
import { createTestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const shell = vi.hoisted(() => ({ call: (_action: string, _input: unknown): Promise<unknown> => Promise.resolve(), cap: (_op: string, _args: unknown): Promise<unknown> => Promise.resolve() }));
vi.mock("@mini/sdk", () => {
  const call = (action: string, input: unknown) => shell.call(action, input);
  return { mini: {
    app: { id: "dev.mini.belongings" }, context: { workspace: "local:ws_1" }, view: { params: {} }, ui: { setTitle() {} }, settings: {}, updateSettings: async () => ({}),
    typed: () => ({ call }), call, cap: async (capability: string, op: string, args: unknown) => (capability === "schedule" ? { schedules: [] } : shell.cap(op, args)), on: () => () => {}, activeInterval: () => () => {},
  } };
});
import { App } from "../src/App";
import { PhotoDialog } from "../src/Pictures";

let host: ReturnType<typeof createTestHost>, restore: () => void, root: HTMLElement;
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
/** What is read out: nothing that is hidden from a screen reader. */
const heard = (e: Element | null | undefined): string => {
  if (!e) return "";
  const c = e.cloneNode(true) as HTMLElement;
  for (const x of c.querySelectorAll("[aria-hidden=true]")) x.remove();
  return (c.getAttribute("aria-label") ?? c.textContent ?? "").replace(/\s+/g, " ").trim();
};
const said = () => [...document.querySelectorAll('[role="status"]')].map(heard).filter(Boolean);
const button = (name: string, at: ParentNode = document) => {
  const hit = [...at.querySelectorAll<HTMLElement>("button,[role=menuitem]")].filter((b) => heard(b) === name).pop();
  if (!hit) throw new Error(`No “${name}”`);
  return hit;
};
const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].pop() as HTMLElement;
const press = async (name: string, at?: ParentNode) => { const b = button(name, at); await act(async () => { b.focus(); b.click(); }); await settle(); };
const field = (label: string) => [...document.querySelectorAll<HTMLInputElement>("input")].filter((i) => i.labels?.[0]?.textContent === label || i.getAttribute("aria-label") === label).pop() as HTMLInputElement;
const type = async (label: string, value: string) => { await act(async () => { const el = field(label); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
const add = (name: string, x = {}) => host.run<{ thing: { id: string } }>(worker, "belongings.add.v1", { name, ...x });
const mount = async () => { await act(async () => { render(<App />, root); }); await settle(); };

beforeEach(() => {
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) });
  restore = host.clock.install();
  shell.call = (action, input) => host.run(worker, action, input);
  shell.cap = (op, args) => host.ctx.cap("storage", op, args);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); document.body.replaceChildren(); restore(); vi.unstubAllGlobals(); });

it("the rows are a list, and a row's facts are read with a comma, not a dot", async () => {
  await add("Boots", { place: "Hall", returnUntil: "2026-12-30" });
  await mount();
  expect([...root.querySelectorAll("ul")].map((ul) => ul.getAttribute("role"))).toEqual(["list", "list"]);
  expect(heard(root.querySelector("li[data-id] button"))).toBe("BootsReturn by 30 Dec, Hall");
});

it("a search says how many it found, and nothing before one", async () => {
  for (const n of ["Tent", "Tin", "Bag", "Cup", "Fan", "Hood", "Mug", "Saw"]) await add(n);
  await mount();
  expect(said()).toEqual([]);
  await type("Search your things", "t");
  expect(said()).toEqual(["2 things found"]);
  await type("Search your things", "tent");
  expect(said()).toEqual(["1 thing found"]);
});

it("a missing name and a missing borrower are errors of their field", async () => {
  await add("Drill");
  await mount();
  await press("Add thing");
  await press("Add thing", dialog());
  const name = field("What is it");
  expect(name.getAttribute("aria-invalid")).toBe("true");
  expect(heard(document.getElementById(name.getAttribute("aria-describedby") ?? ""))).toBe("Give it a name, like “Washing machine”.");
  await press("Cancel");
  await press("Drill", root.querySelector("ul") as HTMLElement);
  await press("Lend it");
  await press("Lend it", dialog());
  expect(field("Who has it").getAttribute("aria-invalid")).toBe("true");
  expect(document.getElementById(field("Who has it").getAttribute("aria-describedby") ?? "")?.getAttribute("role")).toBe("alert");
});

it("deleted things are a list; bringing one back and emptying it are said", async () => {
  for (const n of ["Tent", "Bag", "Cup"]) { const { thing } = await add(n); if (n !== "Cup") await host.run(worker, "belongings.delete.v1", { id: thing.id }); }
  await mount();
  await press("More");
  await press("Deleted things");
  expect(dialog().querySelector("ul")?.getAttribute("role")).toBe("list");
  expect(dialog().querySelectorAll("li")).toHaveLength(2);
  await press("Bring back Tent");
  expect(said()).toContain("Back in your list: Tent");
  await press("Delete all for good");
  expect(heard(dialog().querySelector('[role="alert"]'))).toBe("This cannot be undone.");
  await press("Delete for good");
  expect(said()).toContain("All deleted for good");
});

it("a large photo has one name, and the next one and the one for the list are said", async () => {
  const photos = [{ id: "a", url: "data:,a" }, { id: "b", url: "data:,b" }];
  await act(async () => { render(<PhotoDialog name="Drill" photos={photos as never} start={0} onFirst={() => {}} onRemove={() => {}} onSaved={() => {}} onClose={() => {}} />, root); });
  expect(document.querySelector("img")?.getAttribute("alt")).toBe("Drill");
  expect(said()).toEqual([]);
  await press("Next photo");
  expect(said()).toEqual(["Photo 2 of 2"]);
  await press("Show in the list");
  expect(said()).toEqual(["This photo shows in the list now"]);
  expect(button("Zoom in").hasAttribute("aria-pressed")).toBe(false);
});
