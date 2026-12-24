// @vitest-environment happy-dom
// One surface on the Team board (labs `surface`): with the lab off the board shows nothing new; on, a note the person puts here
// becomes a card in the column they pick (the same object, not a copy); a linked card says where else it lives and opens it
// there, follows edits made elsewhere, sends its own back, can become a separate copy, and Delete says the others stay. A team
// board refuses, in words.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { SurfaceState } from "@mini/types/oneSurface";
import type { Task } from "../src/core";
import { personalKey, type PersonalState } from "../src/personal";
import { Board } from "../src/Board";

const WS = "local:ws_s";
const KEY = personalKey(WS);
const sdk = vi.hoisted(() => {
  const kv = new Map<string, unknown>();
  const handlers = new Map<string, (input: unknown) => unknown>();
  const posted: { type: string; payload: Record<string, unknown> }[] = [];
  return {
    kv, handlers, posted,
    mini: {
      context: { workspace: "local:ws_s" } as Record<string, unknown>,
      view: { id: "main", params: undefined as unknown, slot: "full-page" },
      kv: {
        get: vi.fn(async (key: string, _ws?: string) => (kv.has(key) ? JSON.parse(JSON.stringify(kv.get(key))) : undefined)),
        set: vi.fn(async (key: string, value: unknown, _ws?: string) => { kv.set(key, JSON.parse(JSON.stringify(value))); }),
        delete: vi.fn(async (key: string) => { kv.delete(key); }),
      },
      ui: { openView: vi.fn(), toast: vi.fn(), setTitle: vi.fn() },
      call: vi.fn(async (_action: string, _args?: unknown): Promise<unknown> => ({})),
      on: vi.fn(() => () => {}),
      activeInterval: vi.fn(() => () => {}),
      sidebar: { on: () => () => {}, set: vi.fn(async () => {}) },
      portal: { request: vi.fn(async () => { throw new Error("the portal must not be called"); }) },
      handle: (name: string, fn: (input: unknown) => unknown) => { handlers.set(name, fn); return () => { if (handlers.get(name) === fn) handlers.delete(name); }; },
      surface: undefined as unknown,
    },
  };
});
vi.mock("@mini/sdk", async (orig) => {
  const { makeSurface } = await import("../../../sdk/js/src/oneSurface");
  sdk.mini.surface = makeSurface((type, payload) => { sdk.posted.push({ type, payload }); }, sdk.mini.handle);
  return { ...(await orig<object>()), mini: sdk.mini };
});

const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 10) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const sent = (type: string) => sdk.posted.filter((p) => p.type === type).map((p) => p.payload);
const button = (re: RegExp) => [...document.querySelectorAll("button")].find((b) => re.test(b.textContent?.trim() ?? "") || re.test(b.getAttribute("aria-label") ?? ""));
function need<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(`missing: ${what}`);
  return v;
}
const state = async (s: SurfaceState) => { await act(async () => { await need(sdk.handlers.get("surface.state"), "surface.state handler")(s); }); await tick(); };
const saved = () => sdk.kv.get(KEY) as PersonalState;

const card = (o: Partial<Task> = {}): Task => ({
  id: "tsk_plan", boardId: KEY, workspaceId: "local:ws_s", projectId: null, title: "Plan", notes: "first line", column: "todo", order: 0,
  assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, createdBy: { id: "me", name: "You" }, via: null,
  createdAt: 1, updatedAt: 1, commentCount: 0, writtenBy: ["external:One surface"], ...o,
});
/** The card as the shell sees it, also a note and a sticky: object rev `rev`, the card's place last saw `seenRev`. */
const linked = (text: string, rev = 1, seenRev = rev): SurfaceState => ({
  on: true,
  objects: [{ id: "obj_abcd1", text, rev, here: [{ scope: KEY, item: "tsk_plan", rev: seenRev }], elsewhere: [
    { app: "dev.mini.notes", appName: "Notes", where: "Notes" }, { app: "dev.mini.canvas", appName: "Canvas", where: "Launch canvas" },
  ] }],
});

async function open(workspace = WS) {
  sdk.mini.context = { workspace, ...(workspace.startsWith("local:") ? {} : { account: "acct" }) };
  await act(async () => { render(h(Board, { ctx: sdk.mini.context as { workspace: string } }), host); });
  await tick();
}
const planCard = () => host.querySelector<HTMLButtonElement>('[data-task="tsk_plan"]');
/** Open the plan card's sheet (its code loads lazily the first time). */
async function openSheet() {
  await act(async () => { need(planCard(), "card").click(); });
  await vi.waitFor(() => expect(document.querySelector(".mini-sheet")).not.toBeNull(), { timeout: 4000 });
  await tick();
}

describe("One surface on the Team board", () => {
  beforeEach(() => {
    sdk.kv.clear(); sdk.posted.length = 0; vi.clearAllMocks();
    sdk.kv.set(KEY, { v: 1, seq: 1, createdAt: 1, tasks: [card()], comments: [] } satisfies PersonalState);
  });
  afterEach(() => { render(null, host); });

  it("keeps task search focused through a composing or held Escape", async () => {
    await open();
    const input = need(host.querySelector<HTMLInputElement>('[aria-label="Search tasks"]'), "task search");
    const pressEscape = (options: KeyboardEventInit = {}) => input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...options }),
    );
    await act(() => {
      input.focus();
      input.value = "Plan";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    for (const options of [{ isComposing: true }, { keyCode: 229 }]) {
      await act(() => { pressEscape(options); });
      expect(input.value).toBe("Plan");
      expect(document.activeElement).toBe(input);
    }
    await act(() => { pressEscape(); });
    expect(input.value).toBe("");
    await act(() => { pressEscape({ repeat: true }); });
    expect(document.activeElement).toBe(input);
    await act(() => { pressEscape(); });
    expect(document.activeElement).not.toBe(input);
    expect(sdk.mini.portal.request).not.toHaveBeenCalled();
    expect(sdk.mini.kv.set).not.toHaveBeenCalled();
  });

  it("says hello, and with the lab off shows nothing new", async () => {
    await open();
    expect(sent("surface.hello").length).toBeGreaterThan(0);
    await state({ on: false, objects: [] });
    expect(host.querySelector(".t-also")).toBeNull();
    await openSheet();
    expect(document.querySelector(".tb-surface")).toBeNull();
  });

  it("takes a note put here as a card in the column the person picks, written as One surface's words", async () => {
    await open();
    await state({ on: true, objects: [] });
    let answer: unknown;
    const take = need(sdk.handlers.get("surface.take"), "surface.take handler");
    await act(async () => { void Promise.resolve(take({ id: "obj_new01", text: "Book the room\nfor Thursday" })).then((a) => { answer = a; }); });
    await tick();
    expect(document.body.textContent).toContain("Put this note on your board?");
    const doing = need([...document.querySelectorAll<HTMLInputElement>('input[name="tb-surface-column"]')].find((i) => i.value === "doing"), "Doing");
    await act(async () => { doing.click(); doing.dispatchEvent(new Event("change", { bubbles: true })); });
    await act(async () => { need(button(/^Put on board$/), "Put on board").click(); });
    await tick();
    const made = need(saved().tasks.find((t) => t.title === "Book the room"), "the new card");
    expect(made).toMatchObject({ notes: "for Thursday", column: "doing", writtenBy: ["external:One surface"] });
    expect(answer).toEqual({ place: { scope: KEY, item: made.id, where: "Personal board", params: { taskId: made.id } } });
    expect(host.querySelector(`[data-task="${made.id}"]`)).not.toBeNull();
  });

  it("keeps the first note in its confirmation when two surface takes arrive together", async () => {
    await open();
    await state({ on: true, objects: [] });
    const take = need(sdk.handlers.get("surface.take"), "surface.take handler");
    let first: unknown, second: unknown;
    await act(() => {
      void Promise.resolve(take({ id: "obj_one01", text: "First note" })).then(answer => { first = answer; });
      void Promise.resolve(take({ id: "obj_two02", text: "Second note" })).then(answer => { second = answer; });
    });
    await tick();
    expect(document.body.textContent).toContain("First note");
    expect(document.body.textContent).not.toContain("Second note");
    expect(second).toEqual({ refused: "The board is already asking about another note. Try again in a moment." });

    await act(() => need(button(/^Put on board$/), "Put on board").click());
    await tick();
    expect(saved().tasks.map(t => t.title)).toEqual(["Plan", "First note"]);
    expect(first).toMatchObject({ place: { scope: KEY, where: "Personal board" } });
  });

  it("'Not now' puts nothing on the board and says why", async () => {
    await open();
    await state({ on: true, objects: [] });
    let answer: unknown;
    await act(async () => { void Promise.resolve(need(sdk.handlers.get("surface.take"), "take")({ id: "obj_new01", text: "Nope" })).then((a) => { answer = a; }); });
    await tick();
    await act(async () => { need(button(/^Not now$/), "Not now").click(); });
    await tick();
    expect(answer).toEqual({ refused: "No column was picked, so nothing was put on the board." });
    expect(saved().tasks).toHaveLength(1);
  });

  it("a linked card says where else it lives, and opens it there", async () => {
    await open();
    await state(linked("Plan\nfirst line"));
    expect(host.querySelector(".t-also")?.textContent?.trim()).toBe("Also on: Notes, Launch canvas");
    await openSheet();
    expect(document.querySelector(".tb-surface-also")?.textContent).toBe("Also on: Notes, Launch canvas");
    await act(async () => { need(button(/^Open in Notes$/), "Open in Notes").click(); });
    await act(async () => { need(button(/^Open on Launch canvas$/), "Open on Launch canvas").click(); });
    expect(sent("surface.open")).toEqual([{ id: "obj_abcd1", app: "dev.mini.notes" }, { id: "obj_abcd1", app: "dev.mini.canvas" }]);
  });

  it("the Table view shows where else a linked card lives, as the Board view's cards do", async () => {
    sdk.kv.set("teamboard.view.workspace", { view: "table", sort: null });
    await open();
    await vi.waitFor(() => expect(host.querySelector("table.tv")).not.toBeNull(), { timeout: 4000 });
    await state({ on: false, objects: [] });
    expect(host.querySelector(".tv-also")).toBeNull();
    await state(linked("Plan\nfirst line"));
    expect(host.querySelector(".tv-also")?.textContent?.trim()).toBe("Also on: Notes, Launch canvas");
  });

  it("the Timeline view shows it too: on a scheduled bar, an unscheduled chip and the narrow list", async () => {
    const day = new Date(); const due = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
    sdk.kv.set(KEY, { v: 1, seq: 2, createdAt: 1, tasks: [card(), card({ id: "tsk_ship", title: "Ship", notes: "", order: 1, due })], comments: [] } satisfies PersonalState);
    sdk.kv.set("teamboard.view.workspace", { view: "timeline", sort: null });
    await open();
    await vi.waitFor(() => expect(host.querySelector(".tl")).not.toBeNull(), { timeout: 4000 });
    const both: SurfaceState = { on: true, objects: [...linked("Plan\nfirst line").objects, { id: "obj_ship1", text: "Ship", rev: 1, here: [{ scope: KEY, item: "tsk_ship", rev: 1 }], elsewhere: [{ app: "dev.mini.notes", appName: "Notes", where: "Notes" }] }] };
    await state({ on: false, objects: [] });
    expect(host.querySelector('[data-unscheduled="tsk_plan"]')?.getAttribute("aria-label")).toBeNull();
    await state(both);
    expect(host.querySelector('[data-unscheduled="tsk_plan"]')?.getAttribute("aria-label")).toBe("Plan. Also on: Notes, Launch canvas");
    expect(host.querySelector('.tl-pill[data-task="tsk_ship"]')?.getAttribute("aria-label")).toMatch(/^Ship, .+\. Also on: Notes$/);
    expect(host.querySelector('.tl-pill[data-task="tsk_ship"] svg')).not.toBeNull();
  });

  it("follows an edit made in Notes or on the canvas, and says it has seen it", async () => {
    await open();
    await state(linked("Plan\nfirst line"));
    await state(linked("Plan, v2\nchanged elsewhere", 2, 1));
    await tick();
    expect(saved().tasks[0]).toMatchObject({ title: "Plan, v2", notes: "changed elsewhere" });
    expect(planCard()?.querySelector(".t-title")?.textContent).toBe("Plan, v2");
    expect(sent("surface.seen")).toContainEqual({ id: "obj_abcd1", rev: 2 });
    expect(sent("surface.edit")).toEqual([]);
  });

  it("does not overwrite a linked note with stale card text when following a revision fails", async () => {
    await open();
    await state(linked("Plan\nfirst line"));
    const set = need(sdk.mini.kv.set.getMockImplementation(), "fixture storage");
    sdk.mini.kv.set.mockImplementation(async (key, value, ws) => {
      if (key === KEY) throw new Error("Fixture storage refused the card update");
      return set(key, value, ws);
    });
    const remote = "Plan from Notes\nnewer shared text";
    try {
      await state(linked(remote, 2, 1));
      expect(saved().tasks[0]).toMatchObject({ title: "Plan", notes: "first line" });
      expect(sent("surface.seen")).toEqual([]);
      expect(sent("surface.edit")).toEqual([]);
    } finally {
      sdk.mini.kv.set.mockImplementation(set);
    }
    // The shell may deliver its still-unacknowledged revision again once the card can be written.
    await state(linked(remote, 2, 1));
    expect(sent("surface.edit")).toEqual([]);
    expect(saved().tasks[0]).toMatchObject({ title: "Plan from Notes", notes: "newer shared text" });
    expect(sent("surface.seen")).toEqual([{ id: "obj_abcd1", rev: 2 }]);
  });

  it("sends its own edit back once the sheet is saved, never while it is open", async () => {
    await open();
    await state(linked("Plan\nfirst line"));
    await openSheet();
    const title = need(document.querySelector<HTMLInputElement>('[aria-label="Task title"]'), "title");
    title.value = "Plan for Friday";
    await act(async () => { title.dispatchEvent(new Event("input", { bubbles: true })); });
    await state(linked("Plan\nfirst line"));
    expect(sent("surface.edit")).toEqual([]);
    await act(async () => { need(button(/^Save$/), "Save").click(); });
    await tick();
    expect(sent("surface.edit")).toEqual([{ id: "obj_abcd1", text: "Plan for Friday\nfirst line" }]);
  });

  it("two versions kept: the card says so on its face, and its sheet offers one press to choose", async () => {
    await open();
    const st = linked("Plan\nfirst line", 3);
    await state({ on: true, objects: st.objects.map((o) => ({ ...o, others: [{ where: "Notes", text: "Plan\nfrom the note" }] })) });
    expect(host.querySelector(".t-also")?.textContent?.trim()).toBe("Two versions: open to choose");
    await openSheet();
    const strip = need(document.querySelector(".tb-surface"), "strip");
    expect([...strip.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Choose a version"]);
    await act(async () => { need(button(/^Choose a version$/), "Choose a version").click(); });
    await tick();
    await act(async () => { need(document.querySelector<HTMLButtonElement>('button[aria-label="Keep this version: From Notes"]'), "Keep").click(); });
    expect(sent("surface.choose")).toEqual([{ id: "obj_abcd1", rev: 3, pick: 1 }]);
    expect(document.querySelector(".mini-sheet")).not.toBeNull();
    await state(linked("Plan\nfrom the note", 4, 3));
    expect(saved().tasks[0]).toMatchObject({ notes: "first line" });
    await act(async () => { need(button(/^Close$/), "Close").click(); });
    await tick();
    expect(saved().tasks[0]).toMatchObject({ title: "Plan", notes: "from the note" });
  });

  it("a card that grew too long tells the shell and says so in its sheet; one behind a longer note says why", async () => {
    sdk.kv.set(KEY, { v: 1, seq: 1, createdAt: 1, tasks: [card({ notes: "x".repeat(4001) })], comments: [] } satisfies PersonalState);
    await open();
    await state(linked("Plan\nfirst line"));
    expect(sent("surface.long")).toEqual([{ id: "obj_abcd1", long: true }]);
    expect(sent("surface.edit")).toEqual([]);
    await openSheet();
    expect(document.querySelector(".tb-surface-warn")?.textContent).toMatch(/^Too long to share \(4,000 characters at most\)/);
  });

  it("reads out that a card is too long when it becomes so while it is open", async () => {
    await open();
    await state(linked("Plan\nfirst line"));
    await openSheet();
    const line = need(document.querySelector('.tb-surface [role="status"]'), "the line for warnings");
    expect(line.textContent).toBe("");
    const st = linked("Plan\nfirst line");
    await state({ on: true, objects: st.objects.map((o) => ({ ...o, elsewhere: o.elsewhere.map((e, i) => (i ? e : { ...e, long: true })) })) });
    expect(line.isConnected).toBe(true);
    expect(line.textContent).toMatch(/\S/);
    expect(line.classList.contains("tb-surface-warn")).toBe(true);
  });

  it("a card that was gone before the board opened is unlinked after a moment", async () => {
    sdk.kv.set(KEY, { v: 1, seq: 1, createdAt: 1, tasks: [], comments: [] } satisfies PersonalState);
    await open();
    await state(linked("Plan\nfirst line"));
    expect(sent("surface.unlink")).toEqual([]);
    await vi.waitFor(() => expect(sent("surface.unlink")).toEqual([{ id: "obj_abcd1", why: "deleted" }]), { timeout: 4500 });
  });

  it("'Make a separate copy' breaks the link and leaves every text as it is", async () => {
    await open();
    await state(linked("Plan\nfirst line"));
    await openSheet();
    await act(async () => { need(button(/^Make a separate copy$/), "Make a separate copy").click(); });
    await tick();
    expect(sent("surface.unlink")).toEqual([{ id: "obj_abcd1", why: "copy" }]);
    expect(sdk.mini.ui.toast).toHaveBeenCalledWith("Separate now: Notes and Launch canvas keep their own copy and no longer follow this card.");
    expect(saved().tasks[0]).toMatchObject({ title: "Plan", notes: "first line" });
    expect(host.querySelector(".t-also")).toBeNull();
  });

  it("Delete says the note and the sticky stay, deletes only this card, and never anything elsewhere", async () => {
    await open();
    await state(linked("Plan\nfirst line"));
    await openSheet();
    await act(async () => { need([...document.querySelectorAll<HTMLButtonElement>(".mini-sheet button")].find((b) => b.textContent?.trim() === "Delete"), "Delete").click(); });
    await tick();
    expect(document.querySelector(".tb-surface-delete")?.textContent).toBe("It is removed from this board only. Notes and Launch canvas keep it, and no longer follow this card.");
    await act(async () => { need([...document.querySelectorAll<HTMLButtonElement>(".mini-dialog button")].find((b) => b.textContent?.trim() === "Delete"), "confirm Delete").click(); });
    await tick();
    expect(saved().tasks).toEqual([]);
    expect(sent("surface.unlink")).toEqual([{ id: "obj_abcd1", why: "deleted" }]);
    expect(sent("surface.edit")).toEqual([]);
    expect(sdk.mini.ui.toast).toHaveBeenCalledWith("Task deleted. Still in Notes and Launch canvas.");
  });

  it("a card deleted elsewhere (an agent's action) leaves the object and touches nothing else", async () => {
    await open();
    await state(linked("Plan\nfirst line"));
    sdk.kv.set(KEY, { ...saved(), tasks: [] });
    // the board reads itself again when its pane comes back (not within a quarter second of the last read)
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); window.dispatchEvent(new Event("focus")); });
    await tick();
    await vi.waitFor(() => expect(sent("surface.unlink")).toEqual([{ id: "obj_abcd1", why: "deleted" }]));
    expect(sent("surface.edit")).toEqual([]);
  });

  it("a team board refuses a note, in words, and shows nothing linked", async () => {
    sdk.mini.portal.request.mockImplementation(async () => new Promise(() => {}));
    await open("acct/ws_team");
    await state({ on: true, objects: [] });
    const answer = await need(sdk.handlers.get("surface.take"), "take")({ id: "obj_new01", text: "Plan" });
    expect(answer).toEqual({ refused: "This is your team's board, and a linked card stays on this device. Only your personal board, in a personal workspace, can hold one." });
    expect(document.body.textContent).not.toContain("Put this note on your board?");
  });

  it("'Put in Notes' in an unlinked card's sheet asks the shell to put this same card in Notes", async () => {
    await open();
    await state({ on: false, objects: [] });
    await openSheet();
    expect(button(/^Put in Notes$/)).toBeUndefined();
    await state({ on: true, objects: [] });
    await act(async () => { need(button(/^Put in Notes$/), "Put in Notes").click(); });
    expect(sent("surface.put")).toEqual([{ place: { scope: KEY, item: "tsk_plan", where: "Personal board", params: { taskId: "tsk_plan" } }, text: "Plan\nfirst line", to: "dev.mini.notes" }]);
    await state({ on: true, objects: [{ id: "obj_new01", text: "Plan\nfirst line", rev: 1, here: [{ scope: KEY, item: "tsk_plan", rev: 1 }], elsewhere: [], pending: { app: "dev.mini.notes", appName: "Notes" } }] });
    expect(document.querySelector(".tb-surface-also")?.textContent).toBe("On its way to Notes…");
    expect(button(/^Put in Notes$/)).toBeUndefined();
    expect(button(/^Make a separate copy$/)).toBeUndefined();
  });

  it("a card linked only to a canvas can be put in Notes too; one already in Notes is not offered it", async () => {
    await open();
    await state(linked("Plan\nfirst line"));
    await openSheet();
    expect(button(/^Put in Notes$/)).toBeUndefined();
    await state({ on: true, objects: [{ ...need(linked("Plan\nfirst line").objects[0], "object"), elsewhere: [{ app: "dev.mini.canvas", appName: "Canvas", where: "Launch canvas" }] }] });
    await act(async () => { need(button(/^Put in Notes$/), "Put in Notes").click(); });
    expect(sent("surface.put")).toEqual([{ place: { scope: KEY, item: "tsk_plan", where: "Personal board", params: { taskId: "tsk_plan" } }, text: "Plan\nfirst line", to: "dev.mini.notes" }]);
  });

  it("a team board offers no 'Put in Notes'", async () => {
    sdk.mini.portal.request.mockImplementation(async () => new Promise(() => {}));
    await open("acct/ws_team");
    await state({ on: true, objects: [] });
    expect(button(/^Put in Notes$/)).toBeUndefined();
    expect(sent("surface.put")).toEqual([]);
  });
});
