// @vitest-environment happy-dom
// The window for a file of references: what it says before anything changes, one press that keeps the details with the PDFs and opens
// the reading list in Notes, nothing new the second time, and the way back.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { citeKeyOf, readCite, updateCite } from "../src/cite/kept";
import { ImportRefs } from "../src/refsfile/ImportRefs";

const fx = vi.hoisted(() => ({ kv: new Map<string, unknown>(), files: [] as string[], opened: [] as unknown[], refuse: false, closed: false, recent: [] as { path: string; title: string }[] }));
vi.mock("@mini/sdk", async () => ({
  ...(await import("../../../sdk/js/src/source")),
  mini: {
    context: { workspace: "w" }, on: () => () => {}, typed: () => ({ call: async (id: string) => (id === "reader.library.list.v1" ? { documents: fx.recent } : {}) }),
    kv: { get: async (k: string) => structuredClone(fx.kv.get(k)), set: async (k: string, v: unknown) => { fx.kv.set(k, structuredClone(v)); }, getPrefix: async (p: string) => [...fx.kv].filter(([k]) => k.startsWith(p)).map(([key, value]) => ({ key, value: structuredClone(value) })) },
    fs: { list: async () => { if (fx.closed) throw new Error("taken"); return fx.files.map((name) => ({ name, kind: "file", size: 1, mtime: 1 })); } },
    ui: { openView: (v: unknown) => { if (fx.refuse) throw new Error("no"); fx.opened.push(v); } },
  },
}));
const kv = { get: async (k: string) => fx.kv.get(k), set: async (k: string, v: unknown) => { fx.kv.set(k, v); } };
const LIB = "@article{a, title = {Tides and harbours}, author = {Lee, Ann}, year = 2020, doi = {10.1000/t}}\n@book{b, title = {Quays of the north}, author = {Ray, Bob}, year = 1999}\n@article{c, title = {Typed by hand once}, year = 2001}\n@misc{d, title = {Never\n@misc{e, title = {Lanterns of the coast}, year = 2010}\n";
const host = document.createElement("div");
document.body.append(host);
const done = vi.fn(), problem = vi.fn(), close = vi.fn();
const tick = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const text = () => document.querySelector('[role="dialog"]')?.textContent ?? "";
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name);
const press = async (el: HTMLElement | null | undefined) => { if (!el) throw new Error(`nothing to press in: ${text()}`); await act(async () => { el.click(); }); await tick(); };
const open = async () => { render(null, host); await act(async () => { render(<ImportRefs brought={[{ file: new File([LIB], "lib.bib"), path: "lib.bib" }]} style="apa" onDone={done} onProblem={problem} onClose={close} />, host); }); await tick(); };

beforeEach(async () => {
  fx.kv.clear(); fx.opened.length = 0; fx.refuse = false; fx.closed = false; fx.recent = []; fx.files = ["Lee - 2020 - Tides and harbours.pdf", "Quays of the north.pdf", "typed.pdf", "gone-soon.pdf"];
  await updateCite(kv, "w", "typed.pdf", () => ({ own: { title: "Typed by hand once", year: "2002" } }));
  await updateCite(kv, "w", "deleted.pdf", () => ({ found: { title: "Lanterns of the coast" } }));
});
afterEach(() => { render(null, host); vi.clearAllMocks(); });

describe("importing references", () => {
  it("says what it found, changes nothing before the press, and keeps each PDF's details with it", async () => {
    await open();
    expect(text()).toContain("4 references. 3 are PDFs you have.");
    expect(text()).toContain("2 PDFs get the author, year and the rest from here, for citing.");
    expect(text()).toContain("1 PDF keeps the details you typed.");
    expect(text()).toContain("1 entry can’t be read.");
    expect(text()).toContain("Line 4");
    expect(fx.kv.has(citeKeyOf("w", "Quays of the north.pdf"))).toBe(false);
    await press(button("Add details to 2 PDFs"));
    expect(readCite(fx.kv.get(citeKeyOf("w", "Lee - 2020 - Tides and harbours.pdf"))).given).toEqual({ title: "Tides and harbours", authors: ["Lee, Ann"], year: "2020", doi: "10.1000/t" });
    expect(readCite(fx.kv.get(citeKeyOf("w", "typed.pdf")))).toEqual({ own: { title: "Typed by hand once", year: "2002" } });
    expect(done).toHaveBeenCalledWith("Citation details added to 2 PDFs", expect.any(Function));
    expect(close).toHaveBeenCalled();
    expect(fx.opened).toEqual([]);
    // Again: nothing is new but the one that could be listed.
    await open();
    expect(text()).toContain("2 PDFs have these details already.");
    expect(button("Add details to 2 PDFs")).toBeUndefined();
    // And back to how it was.
    expect(await done.mock.calls[0]?.[1]()).toBe("Taken back. 2 PDFs have the details from before.");
    expect(readCite(fx.kv.get(citeKeyOf("w", "Quays of the north.pdf"))).given).toBeUndefined();
  });
  it("opens the ones with no PDF as a reading list in Notes when that is ticked, once", async () => {
    await open();
    await press(document.querySelector<HTMLElement>('.refs-list-too input[type="checkbox"], .refs-list-too [role="checkbox"]'));
    expect(text()).toContain("Notes opens with the others as a reading list, each with a box to tick and its link. You save it there.");
    await press(button("Add details to 2 PDFs"));
    expect(fx.opened).toEqual([expect.objectContaining({ app: "dev.mini.notes", view: "capture", params: { capture: expect.objectContaining({ title: "Reading list from lib.bib", text: "- [ ] *Lanterns of the coast*. (2010)." }) } })]);
    await open();
    expect(text()).toContain("1 went on a reading list before, so it is not listed again.");
    expect(document.querySelector(".refs-list-too")).toBeNull();
    expect(button("Close")).toBeTruthy();
  });
  it("knows a PDF by the title it was opened with, and says how many it knows by name alone", async () => {
    fx.files = ["scan-1.pdf", "scan-2.pdf"]; fx.recent = [{ path: "scan-1.pdf", title: "Lanterns of the coast" }];
    await open();
    expect(text()).toContain("4 references. 1 is a PDF you have.");
    expect(text()).toContain("Reader knows 1 PDF in your folder by name only. Open it once, then import again, to match it by title.");
  });
  it("still fills what it can while the folder can't be read, and says when Notes is not there", async () => {
    fx.closed = true; fx.refuse = true;
    fx.kv.clear();
    await open();
    expect(text()).toContain("4 references. None is a PDF you have yet.");
    await press(button("List 4 in Notes"));
    expect(problem).toHaveBeenCalledWith("Notes could not be opened. Check that Notes is installed.");
    expect(done).not.toHaveBeenCalled();
    expect([...fx.kv.keys()]).toEqual([]);
  });
});
