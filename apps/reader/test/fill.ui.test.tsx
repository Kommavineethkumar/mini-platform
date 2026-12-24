// @vitest-environment happy-dom
// Fill in and sign (Labs) as a person meets it: nothing with the switch off; the page's boxes and lines by keyboard and pointer;
// the bar, the signature dialog and the last step.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const h = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, reads: 0, caps: [] as unknown[][], answer: { status: "ok", output: { path: "Flat/Lease (filled in).pdf", name: "Lease (filled in).pdf" } } as unknown }));
vi.mock("@mini/sdk", async () => ({ ...(await import("../../../sdk/js/src/source")), mini: { theme: "light", get settings() { return h.settings; }, context: { workspace: "w1" }, on: () => () => {}, kv: { get: async () => { h.reads++; return undefined; }, set: async () => {}, delete: async () => {}, list: async () => [] }, cap: async (...a: unknown[]) => { h.caps.push(a); if ((h.answer as { throws?: unknown }).throws) throw (h.answer as { throws: unknown }).throws; return h.answer; } } }));
vi.mock("../src/fill/save", async (real) => ({ ...(await real<object>()), filledCopy: async () => new TextEncoder().encode("%PDF-1.4 filled") }));

import type { Blank } from "../src/fill/blanks";
import { FillDesk } from "../src/fill/desk";
import type { Field } from "../src/fill/fields";
import { FillPage, FillUi } from "../src/fill/FillUi";
import { keepProblem } from "../src/fill/open";
import { FillStore } from "../src/fill/store";
import { useFill, readable, type FillApi } from "../src/fill/useFill";
import type { DocState, ReaderSession } from "../src/session";

const host = document.createElement("div");
document.body.append(host);
const settle = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
afterEach(() => { act(() => render(null, host)); h.settings = {}; h.reads = 0; h.caps = []; });
const line = (label: string, y: number): Blank => ({ kind: "line", x: 100, y: y - 24, w: 200, h: 24, label, near: 11 });
const field = (key: string, y: number, o: Partial<Field> = {}): Field => ({ id: `${key}R`, key, page: 1, kind: "text", x: 100, y, w: 200, h: 18, label: key, had: "", ...o });
const session = { state: { path: "Flat/Lease.pdf", name: "Lease.pdf", page: 1, generation: 1, status: "ready" }, doc: {}, inThisWorkspace: () => true, bytes: async () => new Uint8Array(4), password: "" } as unknown as ReaderSession;
async function show(blanks: Blank[], fields: Field[] = [], start: object = {}, onClose = () => {}) {
  const page = { page: 1, width: 595, height: 842, view: [1, 0, 0, 1, 0, 0] as never, ref: null, fields, blanks };
  const desk = new FillDesk({ doc: { numPages: 1 } as never, store: FillStore.here(), key: "k", read: async () => page, measure: (s) => s.length * 0.5, say: () => {}, show: () => {} }, { fields, signatures: {}, details: [], permits: { fields: true, place: true }, signed: false, ...start });
  await act(async () => { render(<><FillPage desk={desk} rotation={0} box={{ page: 1, row: 0, x: 0, y: 0, w: 595, h: 842, scale: 1 }} /><FillUi desk={desk} session={session} page={() => 1} onClose={onClose} /></>, host); });
  await settle(5);
  return desk;
}
const q = <T extends HTMLElement>(s: string) => document.querySelector<T>(s);
const by = (text: string) => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem], label")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === text);
const press = async (e: HTMLElement | null | undefined) => { if (!e) throw new Error("nothing to press"); await act(() => { e.click(); }); await settle(); };
const type = async (e: HTMLInputElement | HTMLTextAreaElement | null, v: string) => { if (!e) throw new Error("nowhere to type"); await act(() => { e.value = v; e.dispatchEvent(new Event("input", { bubbles: true })); }); };
const key = async (e: Element | null, k: string, o: KeyboardEventInit = {}) => { await act(() => { e?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await settle(); };

describe("the switch", () => {
  const Host = ({ api }: { api: { now?: FillApi } }) => { api.now = useFill({ session, pages: { current: null }, say: () => {}, tell: () => {}, problem: () => {}, focusPage: () => {}, busy: false }, session.state as DocState); return <div>{api.now.row(() => {})}{api.now.layer}</div>; };
  it("off, shows nothing and reads nothing", async () => {
    vi.useFakeTimers();
    const api: { now?: FillApi } = {};
    act(() => render(<Host api={api} />, host));
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    vi.useRealTimers();
    expect([host.textContent, api.now?.on, api.now?.over, h.reads]).toEqual(["", false, undefined, 0]);
  });
  it("on, has a row in the Reader's menu", () => { h.settings = { labsFillSign: true }; act(() => render(<Host api={{}} />, host)); expect(host.textContent).toBe("Fill in and sign"); });
  it("shows a narrow page at a size that can be written on, only while filling in", () => {
    const prefs = { fit: "width", zoom: 1 };
    expect([readable(false, 360, prefs), readable(true, 1000, prefs)]).toEqual([prefs, prefs]);
    expect(readable(true, 360, prefs)).toEqual({ fit: "actual", zoom: 0.8 });
  });
});

describe("filling in", () => {
  it("types into the form's own boxes, says how many are left, and Enter goes on", async () => {
    const desk = await show([], [field("Name", 100), field("Email", 140), field("Yes", 180, { kind: "tick", on: "Yes" }), field("Office", 220, { locked: true })]);
    const [name, email, office] = [...document.querySelectorAll<HTMLInputElement>("input.fill-field")];
    expect(q(".fill-status")?.textContent).toBe("2 of 2 left");
    act(() => name?.focus());
    await type(name ?? null, "Zoë");
    expect(q(".fill-status")?.textContent).toBe("1 of 2 left");
    await key(name ?? null, "Enter");
    expect(document.activeElement).toBe(email);
    expect(office?.readOnly).toBe(true);
    await press(q('[role="checkbox"]'));
    expect(desk.filled.values).toMatchObject({ Name: "Zoë", "Yes": true });
    expect(q('[role="checkbox"]')?.getAttribute("aria-checked")).toBe("true");
  });
  it("writes on a drawn line: a letter on it starts, Enter goes to the next line, Escape ends with the words picked up", async () => {
    const desk = await show([line("Name", 200), line("Class", 240)]);
    const first = q("[aria-label='Write: Name']");
    first?.focus();
    await key(first, "Z");
    expect(document.activeElement).toBe(q("textarea.fill-typing"));
    await type(q<HTMLTextAreaElement>(".fill-typing"), "Zoë");
    await key(q(".fill-typing"), "Enter");
    expect(q(".fill-typing")?.getAttribute("aria-label")).toBe("Write: Class");
    await type(q<HTMLTextAreaElement>(".fill-typing"), "5 Oak");
    await key(q(".fill-typing"), "Escape");
    expect(desk.filled.items.map((i) => i.kind === "text" && i.text)).toEqual(["Zoë", "5 Oak"]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Text: 5 Oak");
    const x = desk.filled.items[1]?.x ?? 0;
    await key(document.activeElement, "ArrowRight", { shiftKey: true });
    expect(desk.filled.items[1]?.x).toBe(x + 10);
    await key(document.activeElement, "Delete");
    expect(desk.filled.items).toHaveLength(1);
    await key(document.body, "z", { ctrlKey: true });
    expect(desk.filled.items).toHaveLength(2);
  });
  it("offers what was typed before under an empty box, and fills nothing until it is pressed", async () => {
    const desk = await show([], [field("Full name", 100), field("Card number", 140)], { details: [{ kind: "name", value: "Zoë Łukasz", at: 1 }] });
    const [name, card] = [...document.querySelectorAll<HTMLInputElement>("input.fill-field")];
    await act(() => card?.focus());
    expect(q(".fill-offers")).toBeNull();
    await act(() => name?.focus());
    expect(q(".fill-offers")?.textContent).toBe("Zoë Łukasz");
    expect(name?.value).toBe("");
    await key(name ?? null, "ArrowDown");
    expect(document.activeElement?.textContent).toBe("Zoë Łukasz");
    await press(document.activeElement as HTMLElement);
    expect(desk.filled.values["Full name"]).toBe("Zoë Łukasz");
    expect(document.activeElement).toBe(name);
  });
});

describe("a page with nothing drawn to land on, from the keyboard", () => {
  it("a tool puts its thing on the paper, and the arrow keys take it from there", async () => {
    const desk = await show([]);
    await press(by("Tick"));
    const mark = desk.filled.items[0];
    expect([mark?.kind, desk.tool, document.activeElement?.getAttribute("data-fill")]).toEqual(["mark", "auto", mark?.id]);
    await key(document.activeElement, "ArrowRight");
    expect(desk.filled.items[0]?.x).toBeGreaterThan(mark?.x ?? 1e9);
    await press(by("Text"));
    expect(document.activeElement?.tagName).toBe("TEXTAREA");
  });
  it("leaves a page with lines alone: Tab goes to those", async () => { const desk = await show([line("Name", 200)]); await press(by("Text")); expect([desk.tool, desk.typing]).toEqual(["text", null]); });
});

describe("signing", () => {
  it("says once that it is a picture, and keeps nothing unless asked", async () => {
    const desk = await show([line("Signature", 400)]);
    await press(q("[aria-label='Sign: Signature']"));
    const dialog = q("[role=dialog]");
    expect(dialog?.textContent).toContain("This puts a picture of your signature on the page. It is not a certified digital signature.");
    expect(dialog?.querySelector("[role=switch]")?.getAttribute("aria-checked")).toBe("false");
    expect((by("Put it on the page") as HTMLButtonElement).disabled).toBe(true);
    const pad = q(".sign-pad") as HTMLElement;
    pad.getBoundingClientRect = () => ({ left: 0, top: 0, width: 480, height: 180 }) as DOMRect;
    await act(() => { for (const [t, x] of [["pointerdown", 50], ["pointermove", 90], ["pointermove", 150], ["pointerup", 150]] as const) pad.dispatchEvent(new PointerEvent(t, { clientX: x, clientY: 90 + x / 5, button: 0, bubbles: true, pointerId: 1 })); });
    await press(by("Put it on the page"));
    expect(desk.filled.items).toMatchObject([{ kind: "sign" }]);
    expect(desk.signatures.signature).toBeUndefined();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Your signature");
  });
});

describe("the last step", () => {
  it("with nothing filled in, Done just ends it", async () => { const closed = vi.fn(); await show([line("Name", 200)], [], {}, closed); await press(by("Done")); expect(closed).toHaveBeenCalled(); });
  it("saves beside the original through Files, and offers to open the copy", async () => {
    const desk = await show([], [field("Email", 100, { required: true }), field("Name", 140)], { signed: true });
    act(() => { desk.answer(desk.fields[1] as Field, "Zoë Łukasz"); });
    await press(by("Done"));
    const text = q("[role=dialog]")?.textContent ?? "";
    expect(text).toContain("“Email” has to be filled in and is still empty.");
    expect(text).toContain("Someone has signed this PDF");
    expect(text).toContain("Full name: Zoë Łukasz. Kept on this device only.");
    expect(text).not.toContain("Fix the answers"); // not on a signed one
    await press(by("Save a filled copy"));
    await settle(20);
    expect(h.caps[0]).toMatchObject(["actions.invoke", "invoke", { action: "files.pdf.keep.v1", input: { beside: "Flat/Lease.pdf", name: "Lease (filled in).pdf" } }]);
    expect(q("[role=dialog]")?.textContent).toContain("In Flat, beside the original, which is as it was.");
    expect(by("Open the copy")).toBeTruthy();
  });
  it("says why it could not, keeps the answers, and offers a download", async () => {
    const desk = await show([], [field("Name", 100)]);
    act(() => { desk.answer(desk.fields[0] as Field, "Zoë"); });
    h.answer = { throws: { code: "denied_by_rule" } };
    await press(by("Done")); await press(by("Save a filled copy")); await settle(20);
    expect(q("[role=alert]")?.textContent).toContain("One of your rules blocks it.");
    expect(by("Download it instead")).toBeTruthy();
    expect(desk.filled.values).toEqual({ Name: "Zoë" });
    expect(keepProblem({ code: "internal", message: "ENOSPC /home/x" })).not.toContain("ENOSPC");
  });
});
