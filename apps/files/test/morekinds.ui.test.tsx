// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { MOST } from "../src/kinds/media";
import { WORKSPACE } from "../src/policy";
import { book, deck, office, shape, word } from "./office-files";

const h = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, workspace: "one", listeners: new Map<string, Set<(v: unknown) => void>>(), files: {} as Record<string, Uint8Array>, sizes: {} as Record<string, number>, blob: vi.fn(), read: vi.fn(), toast: vi.fn(), send: vi.fn(), copied: "" }));
vi.mock("../src/api", () => ({ explain: (e: Error) => e.message, api: {
  list: async (path: string) => ({ path, entries: Object.keys(h.files).map((p) => ({ path: p, name: p, kind: "file", size: 9, mtime: 1, hidden: false, blocked: false })) }),
  read: async (path: string) => ({ path, size: 1, preview: { kind: "binary", size: h.sizes[path] ?? (h.files[path]?.length ?? 0), summary: "Binary or unreadable file" } }),
  recent: async () => ({ items: [] }), bookmarks: async () => ({ bookmarks: [] }),
} }));
vi.mock("@mini/sdk", () => ({ mini: {
  get settings() { return h.settings; }, get context() { return { workspace: h.workspace }; }, view: { params: {}, slot: "full-page" },
  on: (name: string, fn: (v: unknown) => void) => { const set = h.listeners.get(name) ?? new Set(); set.add(fn); h.listeners.set(name, set); return () => { set.delete(fn); }; },
  handle: () => () => {}, ui: { setTitle: () => {}, toast: h.toast, toastError: h.toast }, intents: { send: h.send },
  fs: { watch: async () => () => {}, read: h.read, fetchBlobRange: h.blob },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const say = (name: string, value: unknown) => act(async () => { for (const fn of h.listeners.get(name) ?? []) fn(value); });
const p = (text: string) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
const cut = (path: string, start: number, end: number) => (h.files[path.slice(WORKSPACE.length + 1)] ?? new Uint8Array()).slice(start, end);
let root: HTMLDivElement;
beforeEach(() => {
  h.settings = { labsKinds: true }; h.workspace = "one"; h.files = {}; h.sizes = {}; h.copied = "";
  for (const fn of [h.blob, h.read, h.toast, h.send]) fn.mockReset();
  h.send.mockResolvedValue({ ok: true });
  h.blob.mockImplementation(async (path: string, { start, end }: { start: number; end: number }) => new Response(cut(path, start, end + 1) as BodyInit, { status: 206, headers: { etag: '"1"' } }));
  h.read.mockImplementation(async (path: string, { offset, length }: { offset: number; length: number }) => ({ data: btoa(String.fromCharCode(...cut(path, offset, offset + length))), eof: true }));
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { h.copied = text; } } });
  root = document.createElement("div"); document.body.append(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); h.listeners.clear(); vi.restoreAllMocks(); });
const must = <T extends Element>(selector: string): T => { const el = root.querySelector<T>(selector); if (!el) throw new Error(`no ${selector}`); return el; };
const pane = () => must<HTMLElement>(".preview-column");
/** The first file opens by itself. */
const mount = async (text: string | RegExp) => { await act(async () => { render(<App />, root); }); await vi.waitFor(() => expect(pane().textContent).toMatch(text)); };
const press = (label: string | RegExp) => act(async () => { [...document.querySelectorAll<HTMLElement>("button")].find((b) => typeof label === "string" ? b.textContent === label : label.test(b.textContent ?? ""))?.click(); });

it("reads nothing while it is off, and follows the switch both ways", async () => {
  h.settings = {}; h.files = { "lease.docx": office(word(p("The rent is due"))) };
  await mount("Binary or unreadable file");
  expect(h.blob).not.toHaveBeenCalled();
  expect(root.querySelector(".kd")).toBeNull();
  h.settings = { labsKinds: true };
  await say("settings", h.settings);
  await vi.waitFor(() => expect(pane().textContent).toContain("The rent is due"));
  h.settings = {};
  await say("settings", h.settings);
  expect(pane().textContent).toContain("Binary or unreadable file");
});

it("shows a document as a page, says what is left out, and copies its text", async () => {
  h.files = { "lease.docx": office(word(p("The rent is due") + p("&lt;img src=x onerror=alert(1)&gt;"))) };
  await mount("The rent is due");
  expect(pane().querySelector("img, script")).toBeNull();
  expect(pane().querySelector(".pv-line")?.textContent).toMatch(/^Word document · .* · 7 words$/);
  expect(pane().querySelector(".kd-foot")?.textContent).toBe("Only the words are shown. Layout, pictures and comments are not.");
  await press("Copy text");
  expect(h.copied).toBe("The rent is due\n\n<img src=x onerror=alert(1)>");
  expect(h.toast).toHaveBeenCalledWith("Copied the text.");
});

it("Find in this file looks through a document, and is not offered before there is one", async () => {
  h.files = { "lease.docx": office(word(p("The rent is due. Rent rises."))) };
  await mount("The rent is due");
  // The page learns that the document can be searched a moment after its words are drawn; until then the keys do nothing.
  const field = await vi.waitFor(async () => {
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true, cancelable: true })); });
    return must<HTMLInputElement>(".find-bar input");
  });
  await act(async () => { field.value = "rent"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await vi.waitFor(() => expect(root.querySelector(".find-count")?.textContent).toBe("1 of 2"));
});

const cells = (...words: string[]) => words.map((w, i) => `<row r="${i + 1}"><c r="A${i + 1}" t="inlineStr"><is><t>${w}</t></is></c></row>`).join("");
const look = async (words: string) => {
  if (!root.querySelector(".find-bar")) await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true, cancelable: true })); });
  const field = must<HTMLInputElement>(".find-bar input");
  await act(async () => { field.value = words; field.dispatchEvent(new Event("input", { bubbles: true })); });
};
const count = () => root.querySelector(".find-count")?.textContent;
const sheet = () => root.querySelector('.kd-tabs [aria-selected="true"]')?.textContent;
const go = async (label: string) => { await act(async () => { root.querySelector<HTMLElement>(`.find-bar [aria-label="${label}"]`)?.click(); }); await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };

it("Find goes through every sheet, to the one a match is in, on and back and round, and leaves the keyboard in the field", async () => {
  h.files = { "plan.xlsx": office(book([{ name: "Budget", rows: cells("Paint", "Lamps") }, { name: "Empty", rows: "" }, { name: "Rooms", rows: cells("Hall tiles", "Tiles, more tiles") }, { name: "Old", state: "hidden", rows: cells("tiles", "paint") }])) };
  await mount("Lamps");
  await look("tiles");
  await vi.waitFor(() => expect([sheet(), count()]).toEqual(["Rooms", "1 of 4"]));
  expect(document.activeElement).toBe(root.querySelector(".find-bar input"));
  await go("Next match"); await go("Next match"); expect([sheet(), count()]).toEqual(["Rooms", "3 of 4"]);
  await go("Next match"); expect([sheet(), count()]).toEqual(["Old (hidden)", "4 of 4"]);
  await go("Next match"); expect([sheet(), count()]).toEqual(["Rooms", "1 of 4"]);
  await go("Previous match"); expect([sheet(), count()]).toEqual(["Old (hidden)", "4 of 4"]);
  await go("Previous match"); expect([sheet(), count()]).toEqual(["Rooms", "3 of 4"]);
  // A match on the sheet that is open keeps it open; a sheet chosen by hand is not left again.
  await press("Budget"); await look("paint");
  await vi.waitFor(() => expect([sheet(), count()]).toEqual(["Budget", "1 of 2"]));
  await press("Empty"); await act(async () => { await new Promise((r) => setTimeout(r, 200)); });
  expect(sheet()).toBe("Empty");
  await look("nowhere");
  await vi.waitFor(() => expect(count()).toBe("No matches"));
  // The words Files itself puts around the sheet are none of the workbook's.
  await look("excel");
  await act(async () => { await new Promise((r) => setTimeout(r, 200)); });
  expect(count()).toBe("No matches");
});

it("Find says when only the first rows of a long sheet were looked through", async () => {
  h.files = { "plan.xlsx": office(book([{ name: "Visits", rows: cells(...Array.from({ length: 600 }, (_, i) => `n${i}`)) }, { name: "Notes", rows: cells("x") }])) };
  await mount("n1");
  await look("n599");
  await vi.waitFor(() => expect(count()).toBe("No matches in the rows shown"));
});

it("reads through the older way where a host has no ranged route", async () => {
  h.blob.mockRejectedValue(new TypeError("no route"));
  h.files = { "lease.docx": office(word(p("Read all the same"))) };
  await mount("Read all the same");
  expect(h.read).toHaveBeenCalled();
});

it("shows sheets by tab, five in sight and the rest in a menu, with hidden ones named", async () => {
  const names = ["Budget", "People", "Rooms", "Travel", "Food", "Rates", "Notes"];
  h.files = { "plan.xlsx": office(book(names.map((name) => ({ name, state: name === "Rates" ? "hidden" : undefined, rows: `<row r="2"><c r="B2" t="inlineStr"><is><t>${name} cell</t></is></c><c r="C2"><v>4.5</v></c></row>` })))) };
  await mount("Budget cell");
  const tabs = () => [...root.querySelectorAll('.kd-tabs [role="tab"]')].map((t) => t.textContent);
  expect(tabs()).toEqual(["Budget", "People", "Rooms", "Travel", "Food"]);
  expect([...root.querySelectorAll(".kd-grid [data-at]")].map((e) => e.getAttribute("data-at"))).toEqual(["A", "B", "C", "2"]);
  expect(root.querySelector(".kd-grid .kd-r")?.textContent).toBe("4.5");
  await press("2 more");
  const rows = [...document.querySelectorAll('[role="menuitem"]')].map((m) => m.textContent);
  expect(rows).toEqual(["Budget", "People", "Rooms", "Travel", "Food", "Notes", "Rates (hidden)"]);
  await act(async () => { document.querySelectorAll<HTMLElement>('[role="menuitem"]')[6]?.click(); });
  await vi.waitFor(() => expect(pane().textContent).toContain("Rates cell"));
  expect(tabs()).toEqual(["Budget", "People", "Rooms", "Travel", "Rates (hidden)"]);
  expect(root.querySelector(".kd-note")?.textContent).toContain("This sheet is hidden in Excel.");
  await press("Copy text");
  expect(h.copied).toBe("\tRates cell\t4.5");
});

it("shows slides as cards and marks a hidden one", async () => {
  h.files = { "trip.pptx": office(deck([{ shapes: shape("title", ["Spring trip"]), notes: ["Say hello"] }, { shapes: shape("title", ["Costs"]), hidden: true }])) };
  await mount("Spring trip");
  const cards = [...root.querySelectorAll(".kd-slide")].map((c) => c.textContent);
  expect(cards).toEqual(["Slide 1Spring tripNotesSay hello", "Slide 2CostsHidden"]);
  expect(root.querySelector(".kd-note")?.textContent).toBe("1 slide is left out of the show, and marked Hidden below.");
});

it("says one sentence for a damaged, an older and a macro file, and reads nothing of the last two", async () => {
  h.files = { "a.docx": new TextEncoder().encode("no zip here") };
  await mount("This file is damaged, or is not what its name says.");
  act(() => render(null, root)); h.blob.mockClear();
  h.files = { "a.xls": new Uint8Array(9) };
  await mount("This is an older kind of Excel file.");
  act(() => render(null, root));
  h.files = { "a.docm": new Uint8Array(9) };
  await mount("can run macros");
  expect(h.blob).not.toHaveBeenCalled();
});

it("a file that went away while the workspace changed is not shown from the other one", async () => {
  h.files = { "lease.docx": office(word(p("Secret of the first"))) };
  h.blob.mockImplementation(async (path: string, { start, end }: { start: number; end: number }) => { h.workspace = "two"; return new Response(cut(path, start, end + 1) as BodyInit, { status: 206 }); });
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(h.blob).toHaveBeenCalled());
  await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
  expect(root.textContent).not.toContain("Secret of the first");
});

const media = () => {
  const el = must<HTMLMediaElement>("audio, video");
  return { el, known: (duration: number) => act(async () => { Object.defineProperty(el, "duration", { configurable: true, value: duration }); el.dispatchEvent(new Event("loadedmetadata")); }) };
};
const plays = (yes: boolean) => {
  vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue(yes ? "maybe" : "");
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x"); vi.spyOn(URL, "revokeObjectURL").mockReturnValue(undefined);
};

it("plays a sound: its length, its speed, and its place kept until Files closes; it stops when the view hides", async () => {
  plays(true);
  const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  h.files = { "call.mp3": new Uint8Array(400) };
  await mount("Play");
  let m = media();
  await m.known(1800);
  expect(pane().querySelector(".pv-line")?.textContent).toBe("Sound (MP3) · 400 B · 30:00");
  const place = must<HTMLInputElement>('input[type="range"]');
  expect(place.getAttribute("aria-valuetext")).toBe("0 seconds of 30 minutes");
  await act(async () => { place.dispatchEvent(new KeyboardEvent("keydown", { key: "PageUp", bubbles: true, cancelable: true })); });
  expect(m.el.currentTime).toBe(60);
  await act(async () => { m.el.currentTime = 700; m.el.dispatchEvent(new Event("timeupdate")); });
  await press("1.5×");
  expect(m.el.playbackRate).toBe(1.5);
  pause.mockClear();
  await say("visibility", false);
  expect(pause).toHaveBeenCalled();
  act(() => render(null, root));
  await mount("Play");
  m = media();
  await m.known(1800);
  expect(pane().textContent).toContain("Carrying on from 11:40");
  expect([m.el.currentTime, m.el.playbackRate]).toEqual([700, 1.5]);
  await press("Start again");
  expect(m.el.currentTime).toBe(0);
});

it("says when it can't be played, or is too large, and hands it on", async () => {
  plays(false);
  h.files = { "clip.mov": new Uint8Array(9) };
  await mount("Mini can't play this kind of video (QuickTime) on this computer.");
  expect(h.blob).not.toHaveBeenCalled();
  await press("Open with another app");
  expect(h.send).toHaveBeenCalledWith({ intent: "open.file", data: { path: `${WORKSPACE}/clip.mov`, mime: "video/quicktime" } });
  act(() => render(null, root));
  h.files = { "film.mp4": new Uint8Array(9) }; h.sizes = { "film.mp4": MOST + 1 };
  await mount("Files plays sound and video up to 200 MB");
  expect(h.blob).not.toHaveBeenCalled();
});
