// @vitest-environment happy-dom
// Fill in a PDF as the person meets it in the App: the switch, starting from More, the boxes on the page and the panel, the
// keyboard, what is kept, the other panels, and the dialog before saving. Drawing pages is a stand-in; the PDF, reading and
// writing it with pdf-lib and the kept draft are real.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { useLayoutEffect } from "preact/hooks";
import { act } from "preact/test-utils";
import { PDFDocument } from "pdf-lib";
import type { ReaderSession } from "../src/session";
import type { PageScrollerProps } from "../src/view/PageScroller";
import { formPdf, PLACES } from "./fixtures/form-pdf.mjs";
import { modelOf, must } from "./labs-kit";

const h = vi.hoisted(() => ({
  sessions: [] as ReaderSession[], settings: {} as Record<string, unknown>, onSettings: new Set<(v: unknown) => void>(),
  kv: new Map<string, unknown>(), kvReads: [] as string[], toasts: [] as string[], apart: false as boolean | undefined, jumps: [] as unknown[], saved: [] as { bytes: Uint8Array; name: string }[],
}));
vi.mock("@mini/sdk", async () => ({
  ...(await import("../../../sdk/js/src/source")),
  mini: {
    theme: "light", view: { params: {}, slot: "full-page" }, context: { workspace: "w1" }, get settings() { return h.settings; },
    kv: { get: async (k: string) => { h.kvReads.push(k); return structuredClone(h.kv.get(k)); }, set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async (k: string) => { h.kv.delete(k); } },
    on: (name: string, cb: (v: unknown) => void) => { if (name !== "settings") return () => {}; h.onSettings.add(cb); return () => { h.onSettings.delete(cb); }; },
    handle: () => () => {}, ui: { setTitle: () => {}, toast: (t: string) => { h.toasts.push(t); }, openView: () => {} }, intents: { initial: () => null }, typed: () => ({ call: () => new Promise(() => {}) }),
  },
}));
vi.mock("../src/session", async (importOriginal) => {
  const m = await importOriginal<typeof import("../src/session")>();
  return { ...m, ReaderSession: class extends m.ReaderSession { constructor() { super(); h.sessions.push(this); } } };
});
vi.mock("../src/api", async (importOriginal) => {
  const m = await importOriginal<typeof import("../src/api")>();
  return { ...m, api: { ...m.api, prefs: () => new Promise(() => {}), library: async () => ({ documents: [] }), savePrefs: async () => ({}), saveProgress: async () => ({}) } };
});
vi.mock("../src/view/save", async (importOriginal) => ({ ...(await importOriginal<object>()), saveCopy: (bytes: Uint8Array, name: string) => { h.saved.push({ bytes, name }); return true; } }));
vi.mock("../src/view/PageScroller", () => ({
  PageScroller: ({ handle, over, boxesApart }: Pick<PageScrollerProps, "handle" | "over" | "boxesApart">) => {
    h.apart = boxesApart;
    useLayoutEffect(() => { handle({ scrollToPage: (n, pos) => { h.jumps.push([n, pos]); } }); return () => handle(null); }, []);
    return <div class="pages">{over?.({ page: 1, row: 0, x: 0, y: 0, w: 612, h: 792, scale: 1 })}</div>;
  },
}));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
const { App } = await import("../src/App");
await Promise.all([import("../src/fill/FillMode"), import("../src/fill/write"), import("../src/labs/LabPanels")]);

const host = document.createElement("div");
document.body.append(host);
const settle = (ms = 30) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const press = async (el: HTMLElement | null | undefined, detail = 1) => { await act(() => { must(el).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail })); }); await settle(); };
const byText = (text: string, root: ParentNode = document) => [...root.querySelectorAll<HTMLElement>("button, [role=menuitem], label")].find((b) => b.textContent?.trim() === text || b.textContent?.trim().startsWith(`${text}`)) ?? null;
const box = (label: string) => must(document.querySelector<HTMLInputElement>(`.fill-page [aria-label="${label}"]`));
const panel = () => document.querySelector<HTMLElement>(".fill-panel");
const tool = (name: string) => document.querySelector<HTMLElement>(`.fill-put-tools [aria-label="${name}"]`);
const count = () => panel()?.querySelector(".fill-count")?.textContent;
const key = async (el: HTMLElement, name: string, more: KeyboardEventInit = {}) => { await act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...more })); }); await settle(5); };
const type = async (el: HTMLInputElement | HTMLTextAreaElement, text: string) => { await act(() => { el.value = text; el.dispatchEvent(new InputEvent("input", { bubbles: true })); }); await settle(5); };
const set = async (settings: Record<string, unknown>) => { await act(() => { h.settings = settings; for (const fn of h.onSettings) fn(settings); }); await settle(); };
const more = async () => { await press(document.querySelector<HTMLElement>('[aria-label="More"]')); return [...document.querySelectorAll("[role=menuitem]")].map((e) => e.textContent); };

let bytes: Uint8Array;
/** The form as pdf.js gives it, by hand: this window cannot run pdf.js. Its boxes keep the numbers they have in the file. */
async function docOf(): Promise<unknown> {
  const doc = await PDFDocument.load(bytes), refs = must(doc.getPages()[0]).node.Annots()?.asArray().map((r) => `${(r as unknown as { objectNumber: number }).objectNumber}R`) ?? [];
  const at = (i: number, fieldName: string, rect: number[], rest: object) => ({ subtype: "Widget", id: refs[i], fieldName, rect, annotationFlags: 4, ...rest });
  const annotations = [
    at(0, "trip.dob", PLACES.born, { fieldType: "Tx", alternativeText: "Date of birth", fieldValue: "", actions: { Format: ['AFDate_FormatEx("dd/mm/yyyy");'] } }),
    at(1, "trip.f1_01", PLACES.child, { fieldType: "Tx", alternativeText: "Child's name", required: true, fieldValue: "" }),
    at(2, "trip.postcode", PLACES.postcode, { fieldType: "Tx", alternativeText: "Postcode", comb: true, maxLen: 8, fieldValue: "" }),
    at(4, "trip.swim", PLACES.swimYes, { fieldType: "Btn", radioButton: true, alternativeText: "Can swim", buttonValue: "Yes" }),
    at(5, "trip.swim", PLACES.swimNo, { fieldType: "Btn", radioButton: true, alternativeText: "Can swim", buttonValue: "No" }),
    at(7, "trip.photos", PLACES.photos, { fieldType: "Btn", checkBox: true, alternativeText: "Photos", exportValue: "Yes", fieldValue: "Off" }),
    at(9, "trip.sign", PLACES.sign, { fieldType: "Sig", alternativeText: "Signature" }),
  ];
  const map = (o: { scale: number; rotation?: number }) => ({ width: 612 * o.scale, height: 792 * o.scale, rotation: o.rotation ?? 0, convertToViewportPoint: (x: number, y: number) => [x * o.scale, (792 - y) * o.scale], convertToPdfPoint: (x: number, y: number) => [x / o.scale, 792 - y / o.scale] });
  return { numPages: 1, fingerprints: ["one"], getMetadata: async () => ({ info: {} }), getPage: async () => ({ rotate: 0, getViewport: map, getAnnotations: async () => annotations, getTextContent: async () => ({ items: [], styles: {} }) }), destroy: async () => {} };
}
const read = async (path = "school/trip.pdf") => {
  const s = must(h.sessions[0]), model = modelOf(["River trip"]);
  s.doc = (await docOf()) as never;
  vi.spyOn(s, "bytes").mockImplementation(async () => bytes);
  await act(() => {
    s.state = { ...s.state, status: "ready", name: "trip.pdf", title: "Trip", path, pages: 1, page: 1, rotation: 0, generation: s.state.generation + 1, model, extracted: 1, textless: false, textFailed: false, outline: [] } as never;
    s.goto(1);
  });
  await settle();
};
const start = async (row = "Fill in…") => { await more(); await press(byText(row)); await vi.waitFor(async () => { await settle(5); expect(document.querySelector(".fill-page [data-box]")).toBeTruthy(); }, 10_000); };

beforeAll(async () => { bytes = await formPdf(); });
beforeEach(async () => {
  h.settings = { labsFillPdf: true }; h.kv.clear(); h.kvReads.length = 0; h.toasts.length = 0; h.saved.length = 0; h.jumps.length = 0; h.sessions.length = Math.min(1, h.sessions.length);
  await act(async () => { render(<App />, host); });
  await read();
});
afterEach(async () => { await act(async () => { render(null, host); }); await settle(); vi.restoreAllMocks(); });

describe("the switch", () => {
  it("off, adds nothing to More, reads nothing that was kept, and puts away what was open", async () => {
    await start();
    await type(box("Date of birth"), "1/1/2017");
    await set({});
    expect([panel(), document.querySelector(".fill-page")]).toEqual([null, null]);
    expect((await more()).join()).not.toMatch(/Fill|filling/);
    await press(document.querySelector<HTMLElement>('[aria-label="More"]'));
    h.kvReads.length = 0;
    await read("school/other.pdf");
    expect(h.kvReads.filter((k) => k.includes(".fill."))).toEqual([]);
    expect(h.apart).toBe(false);
  });
});

describe("filling in", () => {
  it("opens the form's boxes on the page, with how far it is, and draws the page without what is in them", async () => {
    await start();
    expect(count()).toBe("0 of 4 filled");
    expect(h.apart).toBe(true);
    expect(box("Child's name").getAttribute("aria-required")).toBe("true");
    expect(box("Date of birth").getAttribute("aria-description")).toBe("Date as dd/mm/yyyy");
    expect(document.querySelector(".fill-sign")?.textContent).toBe("Left empty for you to sign");
    await type(box("Date of birth"), "14/05/2017");
    await press(box("Can swim 50 m: No"));
    await press(box("Photos"));
    expect(count()).toBe("2 of 4 filled · 1 box ticked");
    const rows = [...must(panel()).querySelectorAll(".fill-row")].map((r) => r.textContent);
    expect(rows).toEqual(["Date of birth14/05/2017", "Child's nameNeeded", "PostcodeEmpty", "Can swim 50 mNo", "PhotosTicked", "SignatureFor you to sign"]);
  });
  it("goes on with Tab in the file's order, back with Shift, over the turned-off places, and to the next empty one", async () => {
    await start();
    await press(byText("Next empty"));
    expect(document.activeElement).toBe(box("Date of birth"));
    await key(box("Date of birth"), "Tab");
    expect(document.activeElement).toBe(box("Child's name"));
    await key(box("Child's name"), "Enter");
    expect(document.activeElement).toBe(box("Postcode"));
    await key(box("Postcode"), "Tab", { shiftKey: true });
    expect(document.activeElement).toBe(box("Child's name"));
    await type(box("Child's name"), "Zoë");
    await press(byText("Next empty"));
    expect(document.activeElement).toBe(box("Postcode"));
    expect(must(panel()).textContent).toContain("0 of 8 characters");
    await key(box("Postcode"), "Escape");
    expect(document.activeElement?.classList.contains("stage")).toBe(true);
    expect(panel()).toBeTruthy();
  });
  it("never types over a letter still being composed", async () => {
    await start();
    const el = box("Postcode");
    await act(() => { el.value = "とうきょうとしぶや"; el.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true })); });
    expect(el.value).toBe("とうきょうとしぶや");
    await act(() => { el.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })); });
    expect(el.value).toBe("とうきょうとしぶ");
  });
  it("keeps it for this PDF alone, says so, and offers to go on when it is opened again", async () => {
    await start();
    await type(box("Child's name"), "Zoë");
    await press(document.querySelector<HTMLElement>('[aria-label="Stop filling in"]'));
    expect(h.toasts.at(-1)).toBe("What you typed is kept on this device.");
    await settle();
    expect([...h.kv.keys()]).toEqual(["mini.reader.fill.v1:w1:p:school%2Ftrip.pdf"]);
    await read("school/other.pdf");
    expect(document.querySelector(".fill-offer")).toBeNull();
    await read();
    expect(document.querySelector(".fill-offer")?.textContent).toContain("You started filling this in.");
    await press(byText("Go on", must(document.querySelector(".fill-offer"))));
    await vi.waitFor(async () => { await settle(5); expect(box("Child's name").value).toBe("Zoë"); }, 10_000);
  });
  it("clears everything on one press, and one Undo brings it back", async () => {
    await start();
    await type(box("Child's name"), "Zoë");
    await press(byText("Clear it"));
    expect([box("Child's name").value, h.kv.size]).toEqual(["", 0]);
    await press(byText("Undo"));
    expect(box("Child's name").value).toBe("Zoë");
  });
  it("gives way to another panel and to the reading view, and says that nothing is lost", async () => {
    await set({ labsFillPdf: true, labsKeyFacts: true });
    await start();
    await type(box("Child's name"), "Zoë");
    await more();
    await press(byText("Dates, amounts and duties"));
    await settle(60);
    expect(panel()).toBeNull();
    expect(h.toasts.at(-1)).toBe("Filling in stopped. What you typed is kept on this device.");
    await start("Go on filling in…");
    expect(document.querySelectorAll("aside.side.labs")).toHaveLength(1);
    await press(document.querySelector<HTMLElement>('[aria-label="Reading view (reflow)"]'));
    await settle(60);
    expect(panel()).toBeNull();
    expect(h.toasts.at(-1)).toContain("it works on the pages");
  });
  it("says at the start when the file cannot be written, before anything is typed", async () => {
    vi.spyOn(must(h.sessions[0]), "bytes").mockResolvedValue(new TextEncoder().encode("not a pdf"));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await more();
    await press(byText("Fill in…"));
    await vi.waitFor(async () => { await settle(5); expect(panel()?.querySelector("[role=alert]")?.textContent).toMatch(/can't write into this PDF/); }, 10_000);
    expect(document.querySelector("[data-box]")).toBeNull();
  });
});

describe("putting things on the page", () => {
  const put = () => [...document.querySelectorAll<HTMLElement>(".fill-put")];
  const page = () => must(document.querySelector<HTMLElement>(".fill-page"));
  const at = async (x: number, y: number) => { await act(() => { page().dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: x, clientY: y, detail: 1 })); }); await settle(); };
  it("puts words where the page is pressed, then moves, sizes, changes and removes them with the keyboard", async () => {
    await start();
    await press(tool("Words"));
    expect(must(panel()).textContent).toContain("Press the page where the words should start.");
    await at(200, 300);
    const area = must(put()[0]?.querySelector("textarea"));
    expect(document.activeElement).toBe(area);
    await type(area, "Anna Berg");
    await key(area, "Escape");
    const it0 = must(put()[0]);
    expect(document.activeElement).toBe(it0);
    expect(it0.getAttribute("aria-label")).toBe("Words: Anna Berg, page 1");
    const left = parseFloat(it0.style.left);
    expect(left).toBe(200);
    await key(it0, "ArrowRight"); await key(it0, "ArrowRight", { shiftKey: true });
    expect(parseFloat(must(put()[0]).style.left)).toBe(left + 11);
    await key(it0, "+");
    expect(must(put()[0]).style.fontSize).toBe("13px");
    await key(it0, "Enter");
    expect(put()[0]?.querySelector("textarea")?.value).toBe("Anna Berg");
    await key(must(put()[0]?.querySelector("textarea")), "Escape");
    await key(must(put()[0]), "Delete");
    expect(put()).toHaveLength(0);
    expect(must(panel()).textContent).toContain("Words removed");
    await press(byText("Undo"));
    expect(put()[0]?.textContent).toContain("Anna Berg");
  });
  it("forgets words left empty, keeps the tick tool in hand until Escape, and needs no mouse", async () => {
    await start();
    await press(tool("Words"));
    await at(50, 50);
    await key(must(put()[0]?.querySelector("textarea")), "Escape");
    expect(put()).toHaveLength(0);
    await press(tool("Tick"));
    await at(80, 80);
    await at(80, 120);
    expect(put()).toHaveLength(2);
    expect(page().dataset.armed).toBe("tick");
    await key(must(put()[1]), "Escape");
    expect(page().dataset.armed).toBeUndefined();
    await press(tool("Today's date"), 0); // Enter on the button: there is no place pointed at
    expect(put()).toHaveLength(3);
    expect(document.activeElement).toBe(put().find((p) => p.dataset.picked !== undefined));
  });
});

describe("saving", () => {
  it("names the copy, where it goes and what is still empty, goes there, and saves the answers", async () => {
    await start();
    await type(box("Date of birth"), "14/05/2017");
    await press(byText("Save a filled copy"));
    const ask = () => must(document.querySelector<HTMLElement>('[role="dialog"]'));
    expect(ask().textContent).toContain("trip filled in.pdf goes to your Downloads folder.");
    expect(ask().textContent).toContain("A needed answer is empty: Child's name.");
    expect(ask().textContent).toContain("The place to sign is left empty for you.");
    await press(byText("Go to it", ask()));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(box("Child's name"));
    await type(box("Child's name"), "Zoë");
    await press(byText("Save a filled copy"));
    await press(byText("Save a filled copy", ask()));
    await vi.waitFor(async () => { await settle(5); expect(ask().textContent).toContain("Your filled copy is ready"); }, 10_000);
    expect(h.saved.map((s) => s.name)).toEqual(["trip filled in.pdf"]);
    const form = (await PDFDocument.load(must(h.saved[0]).bytes)).getForm();
    expect([form.getTextField("trip.f1_01").getText(), form.getTextField("trip.dob").getText()]).toEqual(["Zoë", "14/05/2017"]);
    await press(byText("Done", ask()));
    expect(box("Child's name").value).toBe("Zoë");
  });
});
