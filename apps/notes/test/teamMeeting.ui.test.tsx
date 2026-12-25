// @vitest-environment happy-dom
// When "Shared notes" makes a note, when it only opens one, and what it says otherwise. The room is a stand-in; with real people:
// teamMeeting.two-people.integration.test.tsx.
import { CollabConflictError } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const place = vi.hoisted(() => ({ context: { workspace: "ws_1" } as { workspace: string; project?: string }, collab: undefined as unknown }));
vi.mock("@mini/sdk", async (load) => ({ ...(await load<object>()), mini: place }));
vi.mock("../src/api", () => ({ explain: (e: unknown) => String((e as Error)?.message ?? e) }));
import type { NotesRoom } from "../src/collab";
import type { Note } from "../src/core";
import { teamMeetingId } from "../src/meeting/team";
import { SAID, useTeamMeeting } from "../src/meeting/useTeamMeeting";

const ID = teamMeetingId("evt1"), start = new Date(2026, 11, 24, 10).getTime();
const params = (over: Record<string, unknown> = {}) => ({ teamMeeting: { v: 1, at: Date.now(), workspace: "ws_1", key: "evt1", title: "Launch", start, end: start + 1000, ...over } });

const rows = new Map<string, { value: Note }>();
const room = { status: "live", capabilities: { canWrite: true }, get: (id: string) => rows.get(id), update: vi.fn(async (id: string, value: Note) => { rows.set(id, { value }); }) };
let team: typeof room | null, personal: boolean, status = "";
const open = vi.fn(async (_id: string, _made: boolean) => {}), said = vi.fn(), setError = vi.fn(), flush = vi.fn(async () => true);
let hear: (p: unknown) => boolean = () => false;
function View() {
  hear = useTeamMeeting({ team: () => team as unknown as NotesRoom | null, personal, status, flush, open, announce: said, setError }).hear;
  return null;
}
const host = document.createElement("div");
const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => { await Promise.resolve(); }); };
const draw = async () => { await act(async () => { render(<View />, host); }); await settle(); };
const ask = async (over?: Record<string, unknown>) => { await draw(); let was = false; await act(async () => { was = hear(params(over)); }); await settle(); return was; };
const words = () => setError.mock.calls.map(([w]) => w).filter(Boolean);

beforeEach(() => { vi.useFakeTimers(); rows.clear(); team = room; personal = false; status = "a"; room.status = "live"; room.capabilities.canWrite = true; place.context = { workspace: "ws_1" }; place.collab = undefined; });
afterEach(async () => { await act(async () => render(null, host)); vi.useRealTimers(); vi.clearAllMocks(); });

it("makes the note only if there is none, opens it, and does so once", async () => {
  expect(await ask()).toBe(true);
  expect(room.update).toHaveBeenCalledWith(ID, expect.objectContaining({ id: ID, text: expect.stringMatching(/^Launch, /) }), { ifSeq: 0 });
  // Made just now, it opens ready to type in; opened again, it does not take the keyboard.
  expect(open.mock.calls).toEqual([[ID, true]]);
  status = "b"; await draw(); await act(async () => { vi.advanceTimersByTime(10_000); });
  expect(open).toHaveBeenCalledTimes(1);
  await ask();
  expect(room.update).toHaveBeenCalledTimes(1);
  expect(open).toHaveBeenLastCalledWith(ID, false);
  expect(open).toHaveBeenCalledTimes(2);
  expect(words()).toEqual([]);
});

it("opens a teammate's when they were first by a moment", async () => {
  room.update.mockImplementationOnce(async (id, value) => { rows.set(id, { value }); throw Object.assign(Object.create(CollabConflictError.prototype), { message: "conflict" }); });
  await ask();
  expect(open.mock.calls).toEqual([[ID, false]]);
  expect(words()).toEqual([]);
});

it("waits for the room of a view that has just opened", async () => {
  team = null;
  await ask();
  expect(open).not.toHaveBeenCalled();
  team = room; status = "live"; await draw();
  expect(open.mock.calls).toEqual([[ID, true]]);
});

it("makes nothing offline, for someone who can only read, or for a window that came back; each opens a note that is there", async () => {
  const cases: [keyof typeof SAID, () => void, Record<string, unknown>][] = [
    ["offline", () => { room.status = "offline"; }, {}],
    ["notYet", () => { room.status = "live"; room.capabilities.canWrite = false; }, {}],
    ["gone", () => { room.capabilities.canWrite = true; }, { at: Date.now() - 10 * 60_000 }],
  ];
  for (const [word, so, over] of cases) {
    vi.clearAllMocks(); rows.clear(); so();
    await ask(over); await act(async () => { vi.advanceTimersByTime(6000); });
    expect(words()).toEqual([SAID[word]]);
    expect(open).not.toHaveBeenCalled();
    rows.set(ID, { value: { id: ID } as Note });
    await ask(over);
    expect(open.mock.calls).toEqual([[ID, false]]);
  }
  expect(room.update).not.toHaveBeenCalled();
});

it("makes nothing in another workspace or project than the event's", async () => {
  for (const over of [{ workspace: "ws_2" }, { project: "p1" }]) { vi.clearAllMocks(); await ask(over); expect(words()).toEqual([SAID.elsewhere]); }
  expect(room.update).not.toHaveBeenCalled();
});

it("goes to the team's notes once when Notes was left on the person's own", async () => {
  const setMode = vi.fn();
  personal = true; team = null; place.collab = { scope: () => ({ kind: "personal" }), teamScope: () => ({ kind: "workspace" }), setMode };
  await ask();
  expect(setMode.mock.calls).toEqual([["team"]]);
  personal = false; team = room; status = "live"; await draw();
  expect(open.mock.calls).toEqual([[ID, true]]);
  expect(words()).toEqual([]);

  // It does not come: it says where to look, and does not ask again.
  vi.clearAllMocks(); personal = true; team = null;
  await ask(); await act(async () => { vi.advanceTimersByTime(6000); });
  expect(setMode).toHaveBeenCalledTimes(1);
  expect(words()).toEqual([SAID.elsewhere]);
});

it("leaves everything else the view can be opened with alone", async () => {
  await draw();
  expect(hear({ noteId: "n_1" })).toBe(false);
  expect(hear(null)).toBe(false);
});
