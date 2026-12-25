// @vitest-environment happy-dom
// "Take notes" on an event opens the note it made with the keyboard where the notes go, so the first words typed are kept.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { view } from "../src/core";
import { meetingNote, placeToWrite } from "../src/meeting/model";

const FACTS = { title: "Design review", day: "5 January 2027", time: "10 – 11 AM", people: ["Sam"], agenda: ["The plan"] };
const note = (id: string, text: string) => view({ id, text, pinned: false, createdAt: 1, updatedAt: 1 });
const MEETING = note("n_1", meetingNote(FACTS)), WORDS = note("n_2", "Plan\n\nfirst words");
const api = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), update: vi.fn(), search: vi.fn(async () => []), trash: vi.fn(async () => []), remove: vi.fn(), restore: vi.fn(), revisions: vi.fn(async () => []) }));
const heard = vi.hoisted(() => new Map<string, (v: unknown) => void>());
vi.mock("../src/api", () => ({ api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "local:ws_1" }, settings: {}, view: { params: {}, slot: "full-page" }, on: (name: string, cb: (v: unknown) => void) => { heard.set(name, cb); return () => {}; }, handle: () => () => {}, sidebar: { on: () => () => {} },
  ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() }, kv: { get: async () => null, set: async () => {} },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
import { App } from "../src/App";

let root: HTMLElement;
const settle = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); });
const open = async (params: object) => { await act(async () => { heard.get("command")?.({ name: "view.params", args: params }); }); await settle(); };
const box = () => root.querySelector<HTMLTextAreaElement>(".editor textarea");
beforeEach(async () => { api.list.mockResolvedValue([MEETING, WORDS]); root = document.body.appendChild(document.createElement("div")); await act(async () => { render(<App />, root); }); await settle(); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.clearAllMocks(); });

it("finds the line to write on: under Notes, after what is there, and the end of a note without one", () => {
  const text = meetingNote(FACTS), at = placeToWrite(text);
  expect(`${text.slice(0, at)}|${text.slice(at)}`).toContain("## Notes\n\n|\n## Decisions");
  const more = text.replace("## Notes\n\n", "## Notes\n\nSam likes it\n"), after = placeToWrite(more);
  expect(more.slice(0, after).endsWith("Sam likes it")).toBe(true);
  expect(placeToWrite("Plan\n\nwords")).toBe(11);
  expect(placeToWrite("## Notes")).toBe(8);
});

it("puts the keyboard there when the note was just made for taking notes, and only then", async () => {
  await open({ noteId: "n_1", write: true });
  await vi.waitFor(() => { expect(box()).not.toBeNull(); expect(document.activeElement).toBe(box()); });
  expect(box()?.value.slice(0, box()?.selectionStart).endsWith("## Notes\n\n")).toBe(true);
  (document.activeElement as HTMLElement).blur();
  await open({ noteId: "n_2" });
  expect(box()?.value).toContain("first words");
  expect(document.activeElement).not.toBe(box());
});
