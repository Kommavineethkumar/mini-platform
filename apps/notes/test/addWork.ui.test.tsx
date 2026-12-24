// @vitest-environment happy-dom
// "Add to a task…" from a team note while this device has no connection: a link is not handed over before the team has the note.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { MiniCollab } from "@mini/sdk";
import type { Note } from "../src/core";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, openView: vi.fn(), toastError: vi.fn() }));
vi.mock("../src/api", () => ({ api: { list: async () => [], trash: async () => [], search: async () => [], revisions: async () => [] }, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "ws_1", account: "acc_1", org: "org_1" }, get collab() { return mocks.collab; },
    request: async () => [{ id: "dev.mini.teamboard", enabled: true }], kv: { get: async () => undefined, list: async () => [], set: async () => {}, delete: async () => {} },
    settings: {}, view: { params: {}, slot: "pane" }, on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: mocks.toastError, openView: mocks.openView },
  },
}));
import { createCollabRoom } from "@mini/sdk";
import { App } from "../src/App";
import { note, noteScope, sharedNotes } from "./shared-portal";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const rooms: { close(): void }[] = [];
afterEach(() => { render(null, host); rooms.splice(0).forEach((r) => { r.close(); }); vi.clearAllMocks(); });
const tick = (ms = 10) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const press = async (b: Element | null | undefined) => { if (!b) throw new Error("nothing to press"); await act(async () => { (b as HTMLElement).click(); }); await tick(30); };
const add = async () => {
  await press(host.querySelector('.editor .bar [aria-label="More"]'));
  await press([...document.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent?.startsWith("Add to a task…")));
};

it("waits until the team has the note, then hands it over", async () => {
  const net = sharedNotes();
  net.portal.set("n_a", note("n_a", "Plan"));
  const scope = noteScope("member"), device = net.device(scope);
  mocks.collab = {
    scope: () => scope, teamScope: () => scope, onScope: () => () => {}, setMode: () => {},
    room: async (name: string, opts: object) => { const r = await createCollabRoom<Note>(device.host, name, { ...opts, presenceMs: 0 }); rooms.push(r); return r; },
  } as unknown as MiniCollab;
  await act(async () => { render(<App />, host); });
  await tick();
  await press(host.querySelector(".item"));
  device.offline();
  const ta = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note text"]');
  if (!ta) throw new Error("no text box");
  await act(async () => { ta.value = "Plan for May"; ta.dispatchEvent(new Event("input", { bubbles: true })); });
  await add();
  expect(mocks.openView).not.toHaveBeenCalled();
  expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith("What you wrote last has not reached your team yet, so this note was not added to a task. Try again when you are back online.");

  device.back();
  await vi.waitFor(() => expect(net.text("n_a")).toBe("Plan for May"), { timeout: 3000 });
  await tick(30);
  await add();
  expect(mocks.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.teamboard", view: "main", params: { addWork: expect.objectContaining({ title: "Plan for May", back: { noteId: "n_a" } }) } });
});

it("is not offered to someone whose access is view only, since Board would refuse it; Board itself is still one press away", async () => {
  const net = sharedNotes();
  net.portal.set("n_a", note("n_a", "Plan"));
  const scope = noteScope("viewer"), device = net.device(scope);
  mocks.collab = {
    scope: () => scope, teamScope: () => scope, onScope: () => () => {}, setMode: () => {},
    room: async (name: string, opts: object) => { const r = await createCollabRoom<Note>(device.host, name, { ...opts, presenceMs: 0 }); rooms.push(r); return r; },
  } as unknown as MiniCollab;
  await act(async () => { render(<App />, host); });
  await tick();
  await press(host.querySelector(".item"));
  await press(host.querySelector('.editor .bar [aria-label="More"]'));
  const rows = [...document.querySelectorAll('[role="menuitem"]')].map((b) => b.textContent ?? "");
  expect(rows.some((r) => r.startsWith("Add to a task…"))).toBe(false);
  expect(rows).toContain("Open Team board");
});
