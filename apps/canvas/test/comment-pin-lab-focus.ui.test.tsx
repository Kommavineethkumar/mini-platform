// @vitest-environment happy-dom
// Only preseeded fake board/comment snapshots and a local Settings event are used here.
import { expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/App";
import { FEEDBACK_ROOM, newThread } from "../src/feedback";
import type { BoxShape, ShapeId } from "../src/model";
import { fakeCollab, relay, teamScope } from "./teamNet";

const fixture = vi.hoisted(() => ({
  collab: undefined as unknown,
  settings: { labsReviewRound: true },
  listeners: new Set<(s: { labsReviewRound: boolean }) => void>(),
}));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return fixture.collab; },
      context: { workspace: "ws_1" },
      get settings() { return fixture.settings; },
      view: { params: {} },
      on(event: string, fn: (s: { labsReviewRound: boolean }) => void) {
        if (event !== "settings") return () => {};
        fixture.listeners.add(fn);
        return () => fixture.listeners.delete(fn);
      },
      handle,
      duplicate: real.makeDuplicate(handle),
      ui: { setTitle: () => {}, toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});

const frameId = "fx:1" as ShapeId, shapeId = "fx:2" as ShapeId;
const author = { id: "fixture_author", name: "Fixture author" };
const rect = (patch: Partial<BoxShape>) => ({
  kind: "rect", parent: { id: frameId, pos: "V" }, x: 130, y: 120, w: 100, h: 80, rot: 0,
  fill: "accent", stroke: "accent", ...patch,
});
const need = <T,>(v: T | null): T => {
  if (v === null) throw new Error("Expected a mounted fixture control");
  return v;
};

it.each([
  { name: "hands off only owned focus when an Inspect shape comment marker returns to its frame", preexisting: true },
  { name: "returns focus to Canvas when Inspect is disabled without a pre-existing frame marker", preexisting: false },
])("$name", async ({ preexisting }) => {
  const host = document.createElement("div"), outside = document.createElement("button");
  outside.textContent = "Elsewhere";
  document.body.append(host, outside);
  const stage = (size: number) => function(this: HTMLElement) { return this.classList.contains("stage") ? size : 0; };
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(stage(800));
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(stage(600));
  const ctx = new Proxy({}, {
    get: (_t, key) => key === "measureText" ? (text: string) => ({ width: text.length * 7 }) : () => {},
    set: () => true,
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => ctx) as unknown as typeof HTMLCanvasElement.prototype.getContext);
  const net = relay(), notes = net.room(FEEDBACK_ROOM);
  const snapshot = (value: unknown, seq: number) => ({ value, seq, by: author.id });
  // Fixture data only: no room write, controller action, peer or permission change.
  net.entries.set(frameId, snapshot(rect({ kind: "frame", parent: { id: "root", pos: "V" }, x: 100, y: 100, w: 380, h: 280 }), 1));
  net.entries.set(shapeId, snapshot(rect({}), 2));
  net.arrangement.set("coords", snapshot({ relativeAfter: 0 }, 3));
  if (preexisting) notes.entries.set("t:aaaaaaaaaaaa", snapshot(newThread(frameId, author, "Frame comment", 1), 1));
  notes.entries.set("t:bbbbbbbbbbbb", snapshot(newThread(frameId, author, "Shape comment", 2, shapeId), 2));
  const { collab, kv } = fakeCollab(teamScope("viewer"), net);
  fixture.collab = collab;
  const visible = (id: string) => host.querySelector<HTMLButtonElement>(`button.fb-pin[data-frame="${id}"]`);
  const settings = (labsReviewRound: boolean) => act(async () => {
    fixture.settings = { labsReviewRound };
    for (const notify of fixture.listeners) notify(fixture.settings);
  });
  const state = () => JSON.stringify([[...net.entries], [...net.arrangement], [...notes.entries], [...kv.store]]);
  try {
    await act(async () => { render(<App />, host); });
    await vi.waitFor(() => expect(visible(shapeId)).not.toBeNull());
    const frame = visible(frameId), first = need(visible(shapeId)), board = need(host.querySelector("canvas[tabindex]"));
    const boardLabel = board.getAttribute("aria-label");
    expect(boardLabel).toBeTruthy();
    if (preexisting) expect(need(frame).getAttribute("aria-label")).toContain("1 open thread");
    else expect(frame).toBeNull();
    expect(first.getAttribute("aria-label")).toContain("1 open thread");
    const before = state();
    const bodySet = vi.spyOn(kv, "set"), bodyDelete = vi.spyOn(kv, "delete"), bodyCompare = vi.spyOn(kv, "compareExchange");
    const writesBefore = net.log.length, notesBefore = notes.log.length;

    first.focus();
    expect(document.activeElement).toBe(first);
    outside.focus();
    await settings(false);
    expect(document.activeElement).toBe(outside);
    expect(visible(shapeId)).toBeNull();
    expect(first.isConnected).toBe(false);
    const unownedReturn = need(visible(frameId));
    if (preexisting) {
      expect(unownedReturn).toBe(frame);
      expect(unownedReturn.getAttribute("aria-label")).toContain("2 open threads");
    } else expect(unownedReturn.getAttribute("aria-label")).toContain("1 open thread");

    await settings(true);
    const owned = need(visible(shapeId));
    expect(owned).not.toBe(first);
    expect(visible(frameId)).toBe(frame);
    owned.focus();
    expect(document.activeElement).toBe(owned);
    await settings(false);
    expect(visible(shapeId)).toBeNull();
    expect(owned.isConnected).toBe(false);
    const returned = need(visible(frameId));
    expect(returned.isConnected).toBe(true);
    if (preexisting) {
      expect(returned).toBe(frame);
      expect(returned.getAttribute("aria-label")).toContain("2 open threads");
    } else {
      expect(unownedReturn.isConnected).toBe(false);
      expect(returned).not.toBe(unownedReturn);
      expect(returned.getAttribute("aria-label")).toContain("1 open thread");
    }
    expect(returned.getAttribute("aria-pressed")).toBe("false");
    expect(host.querySelector('.chat.feedback, [data-mini-region="inspect"]')).toBeNull();
    expect(host.querySelector("canvas[tabindex]")).toBe(board);
    expect(board.getAttribute("aria-label")).toBe(boardLabel);
    expect(state()).toBe(before);
    expect(net.log).toHaveLength(writesBefore);
    expect(notes.log).toHaveLength(notesBefore);
    expect(bodySet).not.toHaveBeenCalled();
    expect(bodyDelete).not.toHaveBeenCalled();
    expect(bodyCompare).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(preexisting ? frame : board);
  } finally {
    await act(async () => { render(null, host); });
    host.remove(); outside.remove();
    fixture.collab = undefined;
    fixture.settings = { labsReviewRound: true };
    fixture.listeners.clear();
    vi.restoreAllMocks();
  }
});
