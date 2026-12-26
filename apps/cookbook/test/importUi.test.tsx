// @vitest-environment happy-dom
// Importing and exporting in the real view, on the real worker.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const h = vi.hoisted(() => ({ host: null as unknown as TestHost, fail: 0, calls: 0, handled: {} as Record<string, (input: unknown) => unknown> }));
vi.mock("@mini/sdk", () => {
  const call = async (action: string, input: unknown) => {
    if (action === "cookbook.import.v1" && ++h.calls === h.fail) throw new Error("Mini is not answering.");
    return JSON.parse(JSON.stringify(await h.host.run(worker, action, input)));
  };
  return { mini: { handle: (name: string, fn: (input: unknown) => unknown) => { h.handled[name] = fn; return () => { delete h.handled[name]; }; }, call, typed: () => ({ call }), on: () => () => undefined, onViewParams: () => () => undefined, ui: { setTitle: () => undefined } } };
});
import { App } from "../src/App";

const root = document.createElement("div");
document.body.append(root);
let restore: () => void, saved: Blob[] = [], names: string[] = [];
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 18)); }); };
beforeEach(async () => {
  h.host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10).getTime() }); restore = h.host.clock.install();
  Object.assign(h, { fail: 0, calls: 0 }); saved = []; names = [];
  vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { saved.push(b as Blob); return "blob:x"; });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
  await act(async () => { render(<App />, root); }); await settle();
});
afterEach(async () => { await act(async () => { render(null, root); }); restore(); vi.restoreAllMocks(); });

const nameOf = (e: Element) => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent ?? "").replace(/\s+/g, " ").trim();
const press = async (name: string | RegExp) => {
  const all = [...document.querySelectorAll<HTMLElement>("button, input, select")], hit = all.find((e) => (typeof name === "string" ? nameOf(e) === name : name.test(nameOf(e))));
  if (!hit) throw new Error(`No ${name}. There are: ${all.map(nameOf).join(" | ")}`);
  await act(async () => { hit.click(); }); await settle();
};
const give = async (...files: [name: string, body: BlobPart][]) => {
  const input = document.querySelector<HTMLInputElement>("input[type=file]");
  if (!input) throw new Error("no file input");
  Object.defineProperty(input, "files", { configurable: true, value: files.map(([name, body]) => new File([body], name)) });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); }); await settle();
};
/** A file handed over by Mini's "Bring something in". */
const bring = async (name: string, body: BlobPart, id = "1") => { let said: unknown; await act(async () => { said = h.handled["file.bring"]?.({ id, file: new File([body], name) }); }); await settle(); return said; };
const text = () => document.body.textContent ?? "";
const dishes = async () => (await h.host.run<{ dishes: { name: string }[] }>(worker, "cookbook.dishes.search.v1", { limit: 1000 })).dishes.map((d) => d.name);
const recipe = (name: string, over = {}) => ({ "@type": "Recipe", name, recipeIngredient: ["1 egg", "salt"], recipeInstructions: ["Boil."], totalTime: "PT10M", ...over });

it("from the empty screen: shows what two files hold, adds it, and takes it back", async () => {
  await press("Import recipes");
  await give(["a.json", JSON.stringify([recipe("Egg", { image: "https://example.com/x.jpg" }), recipe("egg"), recipe("")])], ["Toast.md", "## Ingredients\n- 2 slices bread\n"]);
  expect(text()).toContain("2 dishes to add.");
  expect(text()).toContain("Egg2 ingredients · 10 minutes");
  expect(text()).toContain("1 recipe has the name of another recipe in the file");
  expect(text()).toContain("What does not come along: pictures.");
  expect(text()).toContain("1 recipe is left out");
  await press("Add 2 dishes");
  expect(await dishes()).toEqual(["Egg", "Toast"]);
  expect(text()).toContain("Added 2 dishes from 2 files.");
  await press("Undo");
  expect(await dishes()).toEqual([]);
  expect(text()).toContain("Took back 2 dishes from 2 files.");
});
it("keeps what was added when a later part fails, and offers to take it back", async () => {
  h.fail = 2;
  await press("Import recipes");
  await give(["many.json", JSON.stringify(Array.from({ length: 60 }, (_, i) => recipe(`Dish ${i}`)))]);
  await press("Add 60 dishes");
  expect(text()).toContain("50 dishes were added, then it stopped. Mini is not answering.");
  expect(text()).toContain("10 dishes to add.");
  await press("Take them back");
  expect(await dishes()).toEqual([]);
});
it("says why a file cannot be read, and that a cookbook is full", async () => {
  await press("Import recipes");
  await give(["x.json", new Uint8Array([0, 1])]);
  expect(text()).toContain("This is not a text file.");
  await give(["big.json", JSON.stringify(Array.from({ length: 1001 }, (_, i) => recipe(`Dish ${i}`)))]);
  expect(text()).toContain("A cookbook holds up to 1000 dishes");
  expect([...document.querySelectorAll("button")].some((b) => /^Add \d/.test(nameOf(b)))).toBe(false);
});
it("exports all dishes, or the open one, and reads its own file back", async () => {
  for (const name of ["Dal", "Rice"]) await h.host.run(worker, "cookbook.dish.add.v1", { name, ingredients: ["1 cup water"] });
  await act(async () => { render(null, root); render(<App />, root); }); await settle();
  await press("More"); await press("Export"); await press("Save 2 dishes");
  expect(names).toEqual(["Cookbook 2026-12-24.json"]);
  await press("More"); await press("Import"); await give(["back.json", await saved[0]?.text() ?? ""]);
  expect(text()).toContain("2 dishes with the same name are already here");
  await press("Close");
  await press("More"); await press("Export"); await press("To read (Markdown)"); await press("Save 2 dishes");
  expect(names[1]).toBe("Cookbook 2026-12-24.zip");
  await press(/^Dal/); await press("More"); await press("Export"); await press("To read (Markdown)"); await press("Save recipe");
  expect(names[2]).toBe("Dal.md");
  expect(await saved[2]?.text()).toContain("# Dal\n");
});
it("shows a file brought in from Mini in the same window, and adds nothing by itself", async () => {
  expect(await bring("a.json", JSON.stringify([recipe("Egg"), recipe("Soup")]))).toEqual({ taken: true });
  expect(text()).toContain("2 dishes to add.");
  expect(await dishes()).toEqual([]);
  // the same press asked about twice is one press
  await press("Cancel");
  expect(await bring("a.json", JSON.stringify([recipe("Egg")]))).toEqual({ taken: true });
  expect(text()).not.toContain("to add.");
});
