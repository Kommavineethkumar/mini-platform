// @vitest-environment happy-dom
// The kind of a new session: four choices with icon and word, arrow keys, its hint beneath, remembered on this device.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CollabRoomState } from "@mini/kit";
import { Home, KIND_KEY } from "../src/Home";
import { KIND_HINT, KIND_LABEL, KINDS, type SessionInfo } from "../src/model";
import type { Room } from "../src/rooms";

vi.mock("@mini/sdk", async original => ({ ...(await original<object>()), mini: { ui: {} } }));

let root: HTMLDivElement;
let update: ReturnType<typeof vi.fn>;
beforeEach(() => { localStorage.clear(); root = document.body.appendChild(document.createElement("div")); update = vi.fn(async () => {}); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });

function show() {
  const room = { scope: { kind: "personal", key: "k", label: { workspace: "k" } }, status: "ready", update, remove: vi.fn(async () => {}) } as unknown as Room<SessionInfo>;
  // With one session listed: an empty list offers the kinds as start cards instead (home-start-cards.test.tsx).
  const entries = [{ id: "s1", value: { title: "Planning", kind: "meeting", by: { id: "me", name: "Me" }, at: 1 } }];
  const state = { entries, peers: [], status: "ready", readOnly: false } as unknown as CollabRoomState<SessionInfo, unknown>;
  return act(() => render(<Home room={room} state={state} error={null} now={Date.now()} onOpen={() => {}} />, root));
}

const group = () => root.querySelector('[role="radiogroup"]') as HTMLElement;
const radios = () => [...group().querySelectorAll<HTMLButtonElement>('[role="radio"]')];
const checked = () => group().querySelector<HTMLButtonElement>('[aria-checked="true"]') as HTMLButtonElement;
const title = () => root.querySelector('form.new input') as HTMLInputElement;
const hint = () => document.getElementById(group().getAttribute("aria-describedby") ?? "")?.textContent;
const key = (el: HTMLElement, k: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });

it("shows each kind with its icon and word, Brainstorm first chosen, and its hint beneath", async () => {
  await show();
  expect(radios().map((r) => r.textContent)).toEqual(KINDS.map((k) => KIND_LABEL[k]));
  for (const r of radios()) expect(r.querySelector("svg")).not.toBeNull();
  expect(checked().dataset.kind).toBe("brainstorm");
  expect(hint()).toBe(KIND_HINT.brainstorm);
  // One Tab stop: the chosen kind.
  expect(radios().filter((r) => r.tabIndex === 0)).toEqual([checked()]);
});

it("moves the choice with the arrow keys, Home and End, wrapping at the ends", async () => {
  await show();
  checked().focus();
  await key(checked(), "ArrowRight");
  expect(checked().dataset.kind).toBe("build");
  expect(document.activeElement).toBe(checked());
  expect(hint()).toBe(KIND_HINT.build);
  await key(checked(), "ArrowDown");
  expect(checked().dataset.kind).toBe("review");
  await key(checked(), "ArrowRight");
  expect(checked().dataset.kind).toBe("meeting");
  await key(checked(), "ArrowUp");
  expect(checked().dataset.kind).toBe("review");
  await key(checked(), "Home");
  expect(checked().dataset.kind).toBe("meeting");
  await key(checked(), "End");
  expect(checked().dataset.kind).toBe("review");
  expect(radios().filter((r) => r.tabIndex === 0)).toEqual([checked()]);
});

it.each(["composition", "legacy IME"])("does not change the kind with %s navigation", async (mode) => {
  await show();
  const initial = checked();
  initial.focus();
  const original = localStorage.getItem(KIND_KEY);
  const event = new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true });
  Object.defineProperty(event, mode === "composition" ? "isComposing" : "keyCode", { value: mode === "composition" ? true : 229 });
  await act(() => { initial.dispatchEvent(event); });
  expect(event.defaultPrevented).toBe(false);
  expect(checked()).toBe(initial);
  expect(document.activeElement).toBe(initial);
  expect(hint()).toBe(KIND_HINT.brainstorm);
  expect(localStorage.getItem(KIND_KEY)).toBe(original);
  expect(update).not.toHaveBeenCalled();
  await key(initial, "ArrowRight");
  expect(checked().dataset.kind).toBe("build");
  expect(document.activeElement).toBe(checked());
});

it("keeps the title in focus after a kind is chosen with the pointer, and Enter still starts the session", async () => {
  await show();
  title().focus();
  await act(() => { title().value = "Plan the launch"; title().dispatchEvent(new Event("input", { bubbles: true })); });
  const meeting = radios().find((r) => r.dataset.kind === "meeting") as HTMLButtonElement;
  await act(() => { meeting.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })); });
  expect(checked()).toBe(meeting);
  expect(document.activeElement).toBe(title());
  await act(async () => { (root.querySelector("form") as HTMLFormElement).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(update).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ kind: "meeting", title: "Plan the launch" }));
});

it("remembers the chosen kind on this device for the next new session", async () => {
  await show();
  await act(() => { (radios().find((r) => r.dataset.kind === "review") as HTMLButtonElement).click(); });
  expect(localStorage.getItem(KIND_KEY)).toBe("review");
  await act(() => render(null, root));
  await show();
  expect(checked().dataset.kind).toBe("review");
  expect(hint()).toBe(KIND_HINT.review);
});

it("falls back to Brainstorm when the remembered kind is not one Creative knows", async () => {
  localStorage.setItem(KIND_KEY, "party");
  await show();
  expect(checked().dataset.kind).toBe("brainstorm");
});

it("adds no extra button to the form: one primary action", async () => {
  await show();
  const form = root.querySelector("form") as HTMLFormElement;
  const plain = [...form.querySelectorAll("button")].filter((b) => b.getAttribute("role") !== "radio");
  expect(plain.map((b) => b.textContent?.trim())).toEqual(["Open session"]);
});
