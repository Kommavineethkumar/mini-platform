// @vitest-environment happy-dom
// The Comments panel at rest: each thread shows one action. Reply is always there; Resolve stays in the page and in the tab
// order but carries `fb-quiet` (feedback.css hides it until the row is hovered or focused); a resolved thread shows Reopen
// plainly. With bots on the board the long hint moves into the strip's title, and a bot's remove button still works.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { BoardBotsBar } from "../src/BoardBotsBar";
import { FeedbackPanel, type FeedbackProps, type FeedbackRoom } from "../src/FeedbackPanel";
import { newThread, resolution, type Note, type Thread, type ThreadId, type ThreadView } from "../src/feedback";
import type { BoardBot } from "../src/boardBots";
import type { BoardBotsView } from "../src/useBoardBots";

const T = "t:aaaaaaaaaaaa" as ThreadId;
const FRAME = "f1:1" as const;
const ME = { id: "usr_me", name: "Me" };
const reviewer: BoardBot = { key: "k1", botId: "bot_rev", title: "Reviewer", added: 1 };

let host: HTMLElement | null = null;
afterEach(() => { if (host) { render(null, host); host.remove(); host = null; } });

function mount(head: Thread) {
  const entries: { id: string; value: Note; seq: number }[] = [{ id: T, value: head, seq: 1 }];
  const views: ThreadView[] = [{ id: T, value: head, replies: [], orphan: false }];
  const room = {
    scope: { kind: "workspace", key: "ws", self: ME }, status: "live", readOnly: false,
    entries: () => [...entries], get: (id: string) => entries.find((e) => e.id === id),
    update: vi.fn(async () => ({ pending: false })), subscribe: () => () => {},
  } as unknown as FeedbackRoom;
  const el = document.createElement("div");
  host = el;
  document.body.append(el);
  act(() => {
    render(<FeedbackPanel room={room} state={{ entries, arrangement: {}, peers: [], readOnly: false, status: "live" } as unknown as FeedbackProps["state"]} error={null} views={views}
      focus={FRAME} frameName={() => "Frame 1"} frameExists={() => true} framesReady me={ME} composeRequest={0}
      onShow={() => {}} onClose={() => {}} />, el);
  });
  return { el, room };
}
const buttonIn = (el: HTMLElement, label: string) => [...el.querySelectorAll<HTMLButtonElement>(".fb-thread button")].find((b) => b.textContent === label) ?? null;

it("shows Reply plainly and keeps Resolve reachable but quiet on an open thread", async () => {
  const { el, room } = mount(newThread(FRAME, ME, "First pass", 1));
  const reply = buttonIn(el, "Reply"), resolve = buttonIn(el, "Resolve");
  expect(reply?.classList.contains("fb-quiet")).toBe(false);
  expect(resolve?.classList.contains("fb-quiet")).toBe(true);
  expect(resolve?.disabled).toBe(false);
  resolve?.focus();
  expect(document.activeElement).toBe(resolve);
  await act(async () => { resolve?.click(); });
  expect(room.update).toHaveBeenCalledWith(T, expect.objectContaining({ resolved: expect.objectContaining({ by: ME }) }), { ifSeq: 1 });
});

it("shows Reopen, not quiet, as the only action on a resolved thread", () => {
  const { el } = mount({ ...newThread(FRAME, ME, "First pass", 1), ...resolution(ME, 2) });
  const reopen = buttonIn(el, "Reopen");
  expect(reopen?.classList.contains("fb-quiet")).toBe(false);
  expect(buttonIn(el, "Reply")).toBeNull();
});

it("moves the bots hint into the strip's title while bots are listed, and keeps their remove buttons working", async () => {
  const remove = vi.fn(async () => {});
  const view: BoardBotsView = { on: true, bots: [reviewer], status: new Map(), mine: null, mineError: null, listMine: vi.fn(), add: vi.fn(async () => null), remove };
  const el = document.createElement("div");
  host = el;
  document.body.append(el);
  act(() => { render(<BoardBotsBar view={view} readOnly={false} />, el); });
  const strip = el.querySelector<HTMLElement>("[aria-label='Bots on this board']");
  expect(strip?.getAttribute("title")).toContain("Type @ in a comment to tag one.");
  expect(strip?.querySelector(".chat-note")).toBeNull();
  expect(strip?.querySelector(".fb-bots-title")?.classList.contains("sr-only")).toBe(true);
  const x = el.querySelector<HTMLButtonElement>("button[aria-label='Remove Reviewer from this board']");
  await act(async () => { x?.click(); });
  expect(remove).toHaveBeenCalledWith("k1");

  act(() => { render(<BoardBotsBar view={{ ...view, bots: [] }} readOnly={false} />, el); });
  expect(el.querySelector(".chat-note")?.textContent).toContain("Add one of your bots");
  act(() => { render(<BoardBotsBar view={view} readOnly />, el); });
  expect(el.querySelector(".chat-note")?.textContent).toContain("view only");
});

it.each([
  { action: "Resolve", foreground: true },
  { action: "Reopen", foreground: true },
  { action: "Resolve", foreground: false },
] as const)("keeps the exact Canvas thread position while $action waits (owned: $foreground)", async ({ action, foreground }) => {
  const open = newThread(FRAME, ME, "First pass", 1);
  const head = action === "Resolve" ? open : { ...open, ...resolution(ME, 2) };
  const { el, room } = mount(head);
  const control = buttonIn(el, action);
  const row = control?.closest<HTMLLIElement>("li.fb-thread");
  if (!control || !row) throw new Error("Missing Canvas thread resolution control");
  const outside = document.createElement("button");
  outside.type = "button";
  outside.textContent = "Outside control";
  el.prepend(outside);
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const update = vi.mocked(room.update);
  update.mockImplementationOnce(async (id, value) => {
    await waiting;
    return { id, value, seq: 2, by: ME.id, at: 3 };
  });
  (foreground ? control : outside).focus();
  await act(() => control.click());
  expect(control.disabled).toBe(true);
  expect(document.activeElement).toBe(foreground ? row : outside);
  control.click();
  expect(update).toHaveBeenCalledExactlyOnceWith(T,
    expect.objectContaining({ text: head.text, frame: FRAME, resolved: action === "Resolve" ? expect.objectContaining({ by: ME }) : null }),
    { ifSeq: 1 });
  outside.focus();
  await act(() => release());
  await vi.waitFor(() => expect(control.disabled).toBe(false));
  expect(document.activeElement).toBe(outside);
  expect(update).toHaveBeenCalledOnce();
});
