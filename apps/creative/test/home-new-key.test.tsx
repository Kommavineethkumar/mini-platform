// @vitest-environment happy-dom
// N on the list of sessions goes to the title of a new session, for someone who can start one; the empty title field says
// so with a small key hint.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CollabRoomState } from "@mini/kit";
import { Home } from "../src/Home";
import type { Entry, SessionInfo } from "../src/model";
import type { Room } from "../src/rooms";

const who = vi.hoisted(() => vi.fn());
vi.mock("@mini/sdk", async original => ({ ...(await original<object>()), mini: { ui: {}, collab: { who } } }));

const NOW = 1_800_000_000_000;
const row = (id: string): Entry<SessionInfo> => ({ id, value: { title: `Session ${id}`, kind: "meeting", by: { id: "amy", name: "Amy Lee" }, at: NOW - 1000 } });

let root: HTMLDivElement;
beforeEach(() => { localStorage.clear(); root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });

const room = { scope: { kind: "personal", key: "k", label: { workspace: "k" } }, status: "ready", update: vi.fn(async () => {}), remove: vi.fn(async () => {}) } as unknown as Room<SessionInfo>;
const show = (readOnly = false) => act(() => {
  const state = { entries: [row("a"), row("b")], peers: [], status: "ready", readOnly } as unknown as CollabRoomState<SessionInfo, unknown>;
  render(<Home room={room} state={state} error={null} now={NOW} onOpen={() => {}} />, root);
});
const title = () => root.querySelector<HTMLInputElement>("form.new input");
const key = (k: string, target: EventTarget = document.body, o: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o });
  return act(() => { target.dispatchEvent(e); }).then(() => e);
};

it("goes to the title on N, without typing the letter, and says the key in the empty field", async () => {
  await show();
  expect(document.activeElement).not.toBe(title());
  expect(root.querySelector("form.new .key-hint")?.textContent).toBe("N");
  expect(title()?.getAttribute("aria-keyshortcuts")).toBe("N");
  const pressed = await key("n");
  expect(pressed.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(title());
  expect(title()?.value).toBe("");
  // Once something is typed, the hint makes room for it.
  await act(() => { const t = title() as HTMLInputElement; t.value = "Next steps"; t.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(root.querySelector("form.new .key-hint")).toBeNull();
});

it("leaves N alone while typing, with a modifier held, or behind a dialog", async () => {
  await show();
  const typed = await key("n", title() as HTMLInputElement);
  expect(typed.defaultPrevented).toBe(false);
  for (const o of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) expect((await key("n", document.body, o)).defaultPrevented).toBe(false);
  await key("?");
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  expect((await key("n")).defaultPrevented).toBe(false);
});

it("does nothing for someone who cannot start a session, and offers to ask for access", async () => {
  await show(true);
  const ask = [...root.querySelectorAll<HTMLElement>(".hint button")].find((b) => b.textContent === "Ask for access…");
  await act(() => ask?.click());
  expect(who).toHaveBeenCalledWith({ ask: true });
  expect(title()).toBeNull();
  expect((await key("n")).defaultPrevented).toBe(false);
});
