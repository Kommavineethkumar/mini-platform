// @vitest-environment happy-dom
// Importing and exporting in the real view, on the real worker.
import { createTestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const h = vi.hoisted(() => ({ call: (_a: string, _i: unknown): Promise<unknown> => Promise.resolve(), cap: (_op: string, _args: unknown): Promise<unknown> => Promise.resolve(), handled: {} as Record<string, (input: unknown) => unknown> }));
vi.mock("@mini/sdk", () => {
  const call = (a: string, i: unknown) => h.call(a, i);
  return { mini: { handle: (name: string, fn: (input: unknown) => unknown) => { h.handled[name] = fn; return () => { delete h.handled[name]; }; }, app: { id: "dev.mini.belongings" }, context: { workspace: "w" }, view: { params: {} }, ui: { setTitle: () => undefined }, typed: () => ({ call }), call, cap: (_c: string, op: string, args: unknown) => h.cap(op, args), on: () => () => undefined, activeInterval: () => () => undefined } };
});
import { App } from "../src/App";

let host: ReturnType<typeof createTestHost>, restore: () => void, root: HTMLElement, saved: Blob[] = [], files: string[] = [];
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 12)); }); };
const mount = async () => { await act(async () => { render(null, root); render(<App />, root); }); await settle(); };
beforeEach(async () => {
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10), kv: { money: { v: 1, currency: "EUR" } } }); restore = host.clock.install();
  h.call = async (a, i) => JSON.parse(JSON.stringify(await host.run(worker, a, i))); h.cap = (op, args) => host.ctx.cap("storage.kv", op, args);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("createImageBitmap", async () => ({ width: 100, height: 80, close() {} }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ fillRect() {}, drawImage() {} } as unknown as null);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/jpeg;base64,/9j/small");
  saved = []; files = [];
  vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { saved.push(b as Blob); return "blob:x"; });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { files.push(this.download); });
  root = document.createElement("div"); document.body.append(root);
  await mount();
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); restore(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const nameOf = (e: Element) => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent ?? "").replace(/\s+/g, " ").trim();
const find = <T extends HTMLElement = HTMLElement>(name: string | RegExp): T => {
  const all = [...document.querySelectorAll<T>("button, input, select, [role=menuitem]")], hit = all.find((e) => (typeof name === "string" ? nameOf(e) === name : name.test(nameOf(e))));
  if (!hit) throw new Error(`No ${name}. There are: ${all.map(nameOf).join(" | ")}`);
  return hit;
};
const press = async (name: string | RegExp) => { await act(async () => { find(name).click(); }); await settle(); };
const choose = async (name: string, value: string) => { const e = find<HTMLSelectElement>(name); await act(async () => { e.value = value; e.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(); };
const give = async (name: string, body: BlobPart) => {
  const input = document.querySelector<HTMLInputElement>("input[type=file]");
  if (!input) throw new Error("no file input");
  Object.defineProperty(input, "files", { configurable: true, value: [new File([body], name)] });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); }); await settle();
};
/** A file handed over by Mini's "Bring something in". */
const bring = async (name: string, body: BlobPart, id = "1") => { let said: unknown; await act(async () => { said = h.handled["file.bring"]?.({ id, file: new File([body], name) }); }); await settle(); return said; };
const text = () => (document.body.textContent ?? "").replace(/\u00a0/g, " ");
const names = async () => (await host.run<{ things: { name: string; photos: number }[] }>(worker, "belongings.list.v1", {})).things.map((t) => [t.name, t.photos]);

it("from the empty screen: shows what a list holds, adds it, and takes it back", async () => {
  await press("Import a list");
  await give("home.csv", "Item,Room,Purchase price,Purchase date,Colour\nLamp,Hall,€20,03/04/2026,red\nSofa,Hall,$900,,\n,Hall,,,\n");
  expect(text()).toContain("2 things to add.");
  expect(text()).toContain("03/04/2026 is read as 3 April 2026.");
  expect(text()).toContain("1 price could not be read or did not fit, so it is left empty. Prices here are in EUR.");
  expect(text()).toContain("What does not come along: Colour.");
  expect(text()).toContain("1 row is left out");
  await press("Month first");
  expect(text()).toContain("03/04/2026 is read as 4 March 2026.");
  await press("Add 2 things");
  expect(await names()).toEqual([["Lamp", 0], ["Sofa", 0]]);
  await press("Undo");
  expect(await names()).toEqual([]);
  expect(text()).toContain("Took back 2 things from home.csv.");
});
it("asks for the column of names when it cannot tell", async () => {
  await press("Import a list");
  await give("d.csv", "Ding,Ort\nLampe,Flur\n");
  expect(text()).toContain("Choose which column holds the names of the things.");
  await choose("Name", "0"); await choose("Place", "1");
  expect(text()).toContain("LampeFlur");
  await press("Add 1 thing");
  expect(await names()).toEqual([["Lampe", 0]]);
  await press("More"); await press("Import");
  expect(text()).toContain("Last import: 1 thing from d.csv");
  await press("Take them back");
  expect(await names()).toEqual([]);
});
it("exports everything with its photos, and brings it back whole", async () => {
  const { thing } = await host.run<{ thing: { id: string } }>(worker, "belongings.add.v1", { name: "Camera", price: 300 });
  await host.run(worker, "belongings.photo.add.v1", { id: thing.id, photo: "data:image/jpeg;base64,/9j/4AAQphoto123", thumb: "data:image/jpeg;base64,/9j/thumb" });
  await mount();
  await press("More"); await press("Export"); await press("Save file");
  expect(files).toEqual(["Belongings 2026-12-24.zip"]);
  const zip = await saved[0]?.arrayBuffer() ?? new ArrayBuffer(0);
  await press("More"); await press("Import"); await give("b.zip", zip);
  expect(text()).toContain("Nothing to add.");
  expect(text()).toContain("1 thing is already here");
  await press("Close");
  await host.run(worker, "belongings.delete.v1", { id: thing.id }); await host.run(worker, "belongings.deleted.clear.v1", {});
  await mount();
  await press("Import a list"); await give("b.zip", zip);
  expect(text()).toContain("1 thing to add, with 1 photo.");
  await press("Add 1 thing"); await settle();
  expect(await names()).toEqual([["Camera", 1]]);
  const photo = [...host.kv.entries()].find(([k]) => k.startsWith("photo:"))?.[1] as { url: string };
  expect(photo.url).toBe("data:image/jpeg;base64,/9j/4AAQphoto123");
});
it("shows a file brought in from Mini in the same window, and adds nothing by itself", async () => {
  expect(await bring("home.csv", "Item,Serial number\nLamp,A1\nSofa,B2\n")).toEqual({ taken: true });
  expect(text()).toContain("2 things to add.");
  expect(await names()).toEqual([]);
});
