// @vitest-environment happy-dom
// The calm list of sessions: one kind control, one message at a time, quiet rows, long sections capped.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CollabRoomState } from "@mini/kit";
import { Home } from "../src/Home";
import { KIND_LABEL, KINDS, type SessionInfo } from "../src/model";
import type { Room } from "../src/rooms";

vi.mock("@mini/sdk", async original => ({ ...(await original<object>()), mini: { ui: {} } }));

const REFUSED = "The session you were sent to could not be opened: its link is not one Creative understands.";
const entries = Array.from({ length: 11 }, (_, i) => ({
  id: `s${String(i).padStart(2, "0")}`,
  value: { title: `Session ${i}`, kind: "meeting", by: { id: "amy", name: "Amy Lee" }, at: 1_700_000_000_000 + i } satisfies SessionInfo,
}));

let root: HTMLDivElement;
let update: ReturnType<typeof vi.fn>;
beforeEach(() => { localStorage.clear(); root = document.body.appendChild(document.createElement("div")); update = vi.fn(async () => {}); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });

function show(props: { error?: string | null; refused?: boolean; rows?: typeof entries } = {}) {
  const room = { scope: { kind: "personal", key: "k", label: { workspace: "k" } }, status: "ready", update, remove: vi.fn(async () => {}) } as unknown as Room<SessionInfo>;
  const state = { entries: props.rows ?? entries, peers: [], status: "ready", readOnly: false } as unknown as CollabRoomState<SessionInfo, unknown>;
  return act(() => render(<Home room={room} state={state} error={props.error ?? null} now={Date.now()} refused={props.refused} onOpen={() => {}} />, root));
}

const earlier = () => root.querySelector('section[aria-label="Earlier"]') as HTMLElement;
const button = (name: string) => [...root.querySelectorAll<HTMLElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name);

it("chooses the kind of session with one row of choices", async () => {
  await show();
  const form = root.querySelector("form") as HTMLFormElement;
  expect(form.querySelector("select")).toBeNull();
  const group = form.querySelector('[role="radiogroup"][aria-label="Kind of session"]') as HTMLElement;
  expect(group).not.toBeNull();
  expect([...group.querySelectorAll<HTMLInputElement>('input[type="radio"]')].map((o) => o.labels?.[0]?.textContent)).toEqual(KINDS.map((k) => KIND_LABEL[k]));
  expect(group.querySelector<HTMLInputElement>('input[type="radio"]:checked')?.labels?.[0]?.textContent).toBe("Brainstorm");
  expect(root.querySelector("[role=tab]")).toBeNull();
});

it("starts a session of the kind chosen", async () => {
  await show();
  const title = root.querySelector('input[placeholder="What is it about?"]') as HTMLInputElement;
  const review = root.querySelector('form input[type="radio"][data-kind="review"]') as HTMLInputElement;
  await act(() => { title.value = "Design crit"; title.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(() => { review.click(); });
  await act(async () => { (root.querySelector("form") as HTMLFormElement).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(update).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ kind: "review", title: "Design crit" }));
});

it("shows the first eight rows of a long section and the rest on request", async () => {
  await show();
  expect(earlier().querySelectorAll(".session-open")).toHaveLength(8);
  const more = button("Show 3 more");
  expect(more).toBeTruthy();
  await act(() => { more?.click(); });
  expect(earlier().querySelectorAll(".session-open")).toHaveLength(11);
  expect(button("Show 3 more")).toBeUndefined();
});

it("keeps each row quiet: the author in the tooltip, remove in the row's tools", async () => {
  await show();
  const row = earlier().querySelector(".session-row") as HTMLElement;
  const open = row.querySelector(".session-open") as HTMLElement;
  expect(open.getAttribute("title")).toBe("Started by Amy Lee");
  expect(row.querySelector(".session-meta")?.textContent).not.toContain("Amy Lee");
  expect(row.querySelector(".session-title svg")).toBeNull();
  const remove = row.querySelector(".row-tools button") as HTMLElement;
  expect(remove.getAttribute("aria-label")).toBe(`Remove ${open.querySelector(".t")?.textContent} from this list`);
});

it("says one thing at a time, and still says a refused link when it is the only news", async () => {
  await show({ error: "Room failed", refused: true });
  expect(root.textContent).toContain("Room failed");
  expect(root.textContent).not.toContain(REFUSED);
  await show({ refused: true });
  expect(root.textContent?.split(REFUSED)).toHaveLength(2);
});

it("names each row's kind with its icon and word, beside the time", async () => {
  await show();
  const meta = earlier().querySelector(".session-row .session-meta") as HTMLElement;
  const chip = meta.querySelector(".kind-chip") as HTMLElement;
  expect(chip.textContent).toBe(KIND_LABEL.meeting);
  expect(chip.querySelector("svg")).not.toBeNull();
  expect(meta.querySelector(".when")?.textContent).toMatch(/^Started here /);
});

it("explains the four kinds in one line each when there are no sessions yet", async () => {
  await show({ rows: [] });
  expect(root.textContent).toContain("No sessions yet");
  const kinds = [...root.querySelectorAll<HTMLElement>('ul[aria-label="Kinds of session"] li')];
  expect(kinds.map((k) => k.querySelector(".kind-chip")?.textContent)).toEqual(KINDS.map((k) => KIND_LABEL[k]));
  for (const k of kinds) {
    expect(k.querySelector(".kind-chip svg")).not.toBeNull();
    expect(k.querySelector(".kind-hint")?.textContent?.trim()).not.toBe("");
    expect(k.textContent).not.toContain("!");
  }
  // Each kind is a secondary start card; the form's "Open session" stays the one primary button.
  expect(root.querySelectorAll('ul[aria-label="Kinds of session"] button.kind-start')).toHaveLength(KINDS.length);
  expect(root.querySelector('ul[aria-label="Kinds of session"] .btn-primary, ul[aria-label="Kinds of session"] [class*="primary"]')).toBeNull();
});

it("starts with the pointer in the new session field when there are no sessions yet", async () => {
  (document.activeElement as HTMLElement | null)?.blur?.();
  await show({ rows: [] });
  expect(document.activeElement).toBe(root.querySelector('input[placeholder="What is it about?"]'));
});

it("leaves the keyboard where it is when there are sessions", async () => {
  (document.activeElement as HTMLElement | null)?.blur?.();
  await show();
  expect(document.activeElement).not.toBe(root.querySelector('input[placeholder="What is it about?"]'));
});

it("marks a session on now as Live in a word, with its time left and a Join, and only that row", async () => {
  const now = Date.now();
  const on = { id: "live1", value: { title: "Standup", kind: "meeting", by: { id: "amy", name: "Amy Lee" }, at: now - 1, starts: now - 3 * 60_000, ends: now + 12 * 60_000 - 1 } satisfies SessionInfo };
  await show({ rows: [on, ...entries.slice(0, 2)] });
  const live = root.querySelector('section[aria-label="On now"] .session-row') as HTMLElement;
  expect(live.querySelector(".live-mark")?.textContent).toBe("Live");
  expect(live.querySelector(".live-dot")?.getAttribute("aria-hidden")).toBe("true");
  expect(live.querySelector(".when")?.textContent).toBe("12 min left");
  expect(live.querySelector(".session-open .join")?.textContent).toBe("Join");
  expect(earlier().querySelector(".live-mark, .join")).toBeNull();
});
