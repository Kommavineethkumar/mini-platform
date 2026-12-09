// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import type { CollabEntry } from "@mini/types";
import type { ScheduleEvent } from "../src/model";

const fixture = vi.hoisted(() => ({ room: vi.fn(), entries: [] as CollabEntry<ScheduleEvent>[] }));
vi.mock("@mini/sdk", async load => ({
  ...await load<typeof import("@mini/sdk")>(),
  mini: {
    context: { account: "fixture", workspace: "team:fixture" },
    collab: { room: fixture.room, onScope: () => () => {} },
    ui: { setTitle() {} }, activeInterval: () => () => {}, cap: async () => ({}),
  },
}));
vi.mock("@mini/kit", async load => ({
  ...await load<typeof import("@mini/kit")>(),
  useCollabRoom: (room: { name?: string } | null) => ({
    entries: room?.name === "schedule" ? fixture.entries : [], peers: [], readOnly: false, status: "connected",
  }),
  CollabStatusPill: () => null,
}));
import { App } from "../src/App";
import { dayKey } from "../src/model";

const root = document.createElement("div");
const selected = () => root.querySelector<HTMLInputElement>('[placeholder="What is it?"]')!;
const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === name)!;
const choose = (name: string) => act(() => { button(name).click(); });
const openEvent = (title: string) => act(() => { root.querySelector<HTMLButtonElement>(`button.ev-body[aria-label^="${title},"]`)!.click(); });
const fill = (value: string) => act(() => {
  const input = selected(); input.value = value; input.dispatchEvent(new Event("input", { bubbles: true }));
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); fixture.entries = []; fixture.room.mockReset(); });

it.each(["save", "skip", "remove"] as const)("requires a fresh review after a teammate changes the event before %s", async action => {
  const start = new Date(); start.setHours(11, 0, 0, 0);
  const original: CollabEntry<ScheduleEvent> = {
    id: "fixture-event", seq: 10, by: "a", at: +start,
    value: { title: "First version", kind: "meeting", start: +start, end: +start + 3600000,
      host: { id: "a", name: "Author" }, attendees: [], repeat: "daily" },
  };
  const next = { ...original, seq: 11, by: "b", value: { ...original.value, title: "Teammate changed it", notes: "Keep this note" } };
  fixture.entries = [original];
  const update = vi.fn(async () => {});
  const remove = vi.fn(async () => {});
  fixture.room.mockImplementation(async (name: string) => ({
    name, scope: { key: name, kind: "workspace", label: { workspace: "Fixture" } }, status: "connected",
    close() {}, update, remove, get: (id: string) => fixture.entries.find(e => e.id === id),
  }));
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.querySelector(".ev-body")).not.toBeNull());
  await openEvent("First version");
  const day = selected().closest("form")?.querySelector<HTMLInputElement>('input[type="date"]')?.value;
  expect(selected().value).toBe("First version");
  if (action === "save") await fill("Original reviewed draft");
  else await choose("Delete");
  fixture.entries = [next];
  await act(async () => { render(<App />, root); });
  await choose(action === "save" ? "Save" : action === "skip" ? "This one" : "All of them");
  expect(update).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(root.textContent).toContain("Look at it again"));
  if (action === "save") expect(selected().value).toBe("Original reviewed draft");
  await choose("Cancel");
  await openEvent("Teammate changed it");
  if (action === "save") { await fill("New reviewed draft"); await choose("Save"); }
  else { await choose("Delete"); await choose(action === "skip" ? "This one" : "All of them"); }
  if (action === "remove") expect(remove).toHaveBeenCalledExactlyOnceWith("fixture-event", { ifSeq: 11 });
  else expect(update).toHaveBeenCalledExactlyOnceWith("fixture-event", expect.objectContaining(action === "save"
    ? { title: "New reviewed draft", notes: "Keep this note" } : { title: "Teammate changed it", skipped: [day ?? dayKey(+start)] }), { ifSeq: 11 });
});
