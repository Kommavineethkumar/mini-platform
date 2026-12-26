// @vitest-environment happy-dom
// A session is renamed from its row on the list, in place, by anyone who may write there.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CollabRoomState } from "@mini/kit";
import { Home } from "../src/Home";
import type { Entry, SessionInfo } from "../src/model";
import type { Room } from "../src/rooms";

vi.mock("@mini/sdk", async original => ({ ...(await original<object>()), mini: { ui: {} } }));

const amy = { id: "amy", name: "Amy Lee" };
let rows: Entry<SessionInfo>[];
const patch = vi.fn(async (_id: string, _change: object, _base: object) => {});
const onOpen = vi.fn();
let root: HTMLDivElement;
const show = (readOnly = false) => act(() => {
  const room = { scope: { kind: "personal", key: "k", label: { workspace: "k" } }, status: "live", get: (id: string) => rows.find((r) => r.id === id), patch, update: vi.fn(async () => {}), remove: vi.fn(async () => {}) } as unknown as Room<SessionInfo>;
  render(<Home room={room} state={{ entries: rows, peers: [], status: "live", readOnly } as unknown as CollabRoomState<SessionInfo, unknown>} error={null} now={Date.now()} onOpen={onOpen} />, root);
});
beforeEach(() => {
  rows = ["Planning", "Retro"].map((title, i) => ({ id: `s${i + 1}`, value: { title, kind: "meeting", by: amy, at: 1_700_000_000_000 } }));
  patch.mockReset().mockImplementation(async (id, change) => { rows = rows.map((r) => (r.id === id ? { ...r, value: { ...r.value, ...change } } : r)); await show(); });
  onOpen.mockReset();
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); });

const row = (id: string) => {
  const el = root.querySelector<HTMLElement>(`[data-session="${id}"]`);
  if (!el) throw new Error(`Missing row ${id}`);
  return el;
};
const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
/** Something in a row's own menu: "Rename", "Remove from this list". */
const inRowMenu = async (title: string, item: string) => {
  await act(async () => { [...document.querySelectorAll<HTMLElement>("button")].find((b) => b.getAttribute("aria-label") === `More for ${title}`)?.click(); });
  await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.startsWith(item))?.click(); });
};
const field = () => root.querySelector<HTMLInputElement>('.session-row input[aria-label="Session title"]');
const type = (v: string) => act(() => { const el = field(); if (!el) throw new Error("Missing field"); el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
const send = () => act(async () => { field()?.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 0)); });
const key = (el: Element | null, k: string) => act(async () => { el?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });

it("renames in the row, keeps what else the row says, and gives the keyboard back to it", async () => {
  await show();
  await inRowMenu("Planning", "Rename");
  expect(field()?.value).toBe("Planning");
  expect(document.activeElement).toBe(field());
  expect(row("s1").querySelector(".kind-chip")?.textContent).toBe("Meeting");
  expect(row("s2").querySelector("input")).toBeNull();
  await type("  Planning, spring ");
  await send();
  expect(patch).toHaveBeenCalledExactlyOnceWith("s1", { title: "Planning, spring" }, expect.objectContaining({ title: "Planning", by: amy }));
  expect(row("s1").querySelector(".t")?.textContent).toBe("Planning, spring");
  expect(document.activeElement).toBe(row("s1").querySelector(".session-open"));
  expect(onOpen).not.toHaveBeenCalled();
});

it("opens with F2 on the row, and Escape leaves the title as it was", async () => {
  await show();
  await key(row("s2").querySelector(".session-open"), "F2");
  await type("Something else");
  await key(field(), "Escape");
  expect(field()).toBeNull();
  expect(patch).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(row("s2").querySelector(".session-open"));
});

it("waits for a look when someone else renamed it meanwhile", async () => {
  await show();
  await inRowMenu("Planning", "Rename");
  await type("Mine");
  rows = rows.map((r) => (r.id === "s1" ? { ...r, value: { ...r.value, title: "Amy's" } } : r));
  await show();
  expect(field()?.value).toBe("Mine");
  expect(row("s1").querySelector("[role=alert]")?.textContent).toContain("The title changed to Amy's");
  await send();
  expect(patch).not.toHaveBeenCalled();
});

it("brings the words back and says why when the title was not changed", async () => {
  patch.mockImplementationOnce(async () => { throw new Error("No network"); });
  await show();
  await inRowMenu("Planning", "Rename");
  await type("Planning, spring");
  await send();
  expect(field()?.value).toBe("Planning, spring");
  expect(document.activeElement).toBe(field());
  expect(root.querySelector(".creative-notice")?.textContent).toContain("The title was not changed: No network");
});

it("is not offered to someone who can only look", async () => {
  await show(true);
  expect(button("More for Planning")).toBeUndefined();
  await key(row("s1").querySelector(".session-open"), "F2");
  expect(field()).toBeNull();
});

it("shows a web address in a title in short, and gives the whole of it back to edit", async () => {
  const whole = "Review https://github.com/mini/mini/pull/474?diff=split";
  rows = [{ id: "s1", value: { title: whole, kind: "review", by: amy, at: 1_700_000_000_000 } }];
  await show();
  const short = row("s1").querySelector(".t")?.textContent ?? "";
  expect(short).toMatch(/^Review github\.com › /);
  expect(short).not.toContain("://");
  await inRowMenu(short, "Rename");
  expect(field()?.value).toBe(whole);
});
