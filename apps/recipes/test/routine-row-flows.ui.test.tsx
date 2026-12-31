// @vitest-environment happy-dom
// Flows AGT-64, AGT-65 and AGT-67 in the Routines tab: Delete from a routine row's menu (with a confirm naming it and an
// Undo toast), a failed run's row that offers Run again and opens to the step that failed and why, and the event trigger
// picked from app events grouped by app, with a search, keeping any other event name typed in.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { BUILTIN, KEY, KNOWN_EVENTS, type RunRecord, type Routine, eventGroups, runFailure } from "../src/core";
import { type DeletedRoutine, type RoutineRow, api } from "../src/ui/api";
import { App, UNDO } from "../src/ui/App";
import { HeartbeatSheet } from "../src/ui/Heartbeat";
import { RoutineSheet } from "../src/ui/RoutineSheet";
import { planSteps } from "../src/barPreview";
import { EventTrigger } from "../src/ui/parts";

const data = vi.hoisted(() => ({ routines: [] as unknown[], refresh: vi.fn(async () => {}) }));
vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  return { ...actual, useData: () => ({ recipes: BUILTIN, routines: data.routines, actions: [], installed: new Set(), error: null, routineError: null, refresh: data.refresh }) };
});

/** The value, or a failed test when it is missing. */
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("Missing"); return x; };
const recipeId = must(BUILTIN[0]).id;
const rec = (o: Partial<RunRecord> = {}): RunRecord => ({ id: "run1", recipeId, routineId: "rt_a", at: 1_700_000_000_000, durationMs: 900, via: "schedule", status: "ok", summary: "2/2 steps done", steps: [], ...o });
const failedRun = rec({
  status: "partial", summary: "Read folder failed: Folder not found: ~/Finance/2026-12",
  steps: [{ action: "notes.list.v1", label: "List notes", status: "ok", ms: 3 }, { action: "files.read.v1", label: "Read folder", status: "error", error: "Folder not found: ~/Finance/2026-12", ms: 4 }],
});
const row = (id: string, label: string, history: RunRecord[] = [], o: Partial<RoutineRow> = {}): RoutineRow => ({
  id, recipeId, label, inputs: {}, schedule: { kind: "daily", at: "09:00" }, tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, history, ...o,
} as RoutineRow);

afterEach(() => { vi.restoreAllMocks(); data.refresh.mockClear(); data.routines = []; });

async function open(routines: RoutineRow[]) {
  data.routines = routines;
  let command: ((c: { name: string; args?: unknown }) => void) | undefined;
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "test", slot: "full-page", params: { tab: "routines" } });
  vi.spyOn(mini, "on").mockImplementation(((ev: string, cb: never) => { if (ev === "command") command = cb; return () => {}; }) as never);
  vi.spyOn(mini.kv, "get").mockResolvedValue(null as never);
  vi.spyOn(mini.kv, "set").mockResolvedValue();
  const toast = vi.fn();
  const oldUi = must(Object.getOwnPropertyDescriptor(mini, "ui"));
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast } });
  const root = document.createElement("div"); document.body.append(root);
  await act(() => render(<App />, root));
  return {
    root, toast,
    command: (c: { name: string; args?: unknown }) => act(async () => { command?.(c); await new Promise((r) => setTimeout(r, 0)); }),
    close: async () => { await act(() => render(null, root)); root.remove(); Object.defineProperty(mini, "ui", oldUi); },
  };
}
const buttons = (scope: ParentNode = document) => [...scope.querySelectorAll<HTMLButtonElement>("button")];
const byText = (text: string, scope: ParentNode = document) => buttons(scope).find((b) => b.textContent?.trim() === text);
const byLabel = (label: string, scope: ParentNode = document) => scope.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const click = async (b: HTMLElement | null | undefined) => { if (!b) throw new Error("Nothing to click"); await act(async () => { b.click(); await new Promise((r) => setTimeout(r, 0)); }); };
const menuItem = (label: string, text: string) => [...document.querySelectorAll<HTMLButtonElement>(`[role="menu"][aria-label="More for ${label}"] [role="menuitem"]`)].find((b) => b.textContent?.trim() === text);

describe("AGT-64: Delete in a routine row's menu", () => {
  it("asks first, naming the routine; Cancel deletes nothing", async () => {
    const del = vi.spyOn(api, "deleteRoutine");
    const v = await open([row("rt_a", "Weekly vendor check")]);
    await click(byLabel("More for Weekly vendor check", v.root));
    expect(menuItem("Weekly vendor check", "Delete…")).toBeTruthy();
    await click(menuItem("Weekly vendor check", "Delete…"));
    const dialog = document.querySelector('[role="dialog"][aria-label="Delete “Weekly vendor check”?"]');
    expect(dialog).toBeTruthy();
    await click(byText("Cancel", must(dialog)));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(del).not.toHaveBeenCalled();
    await v.close();
  });

  it("deletes on the confirm, offers Undo on the toast, and Undo puts the routine and its history back", async () => {
    const r = row("rt_a", "Weekly vendor check", [rec()]);
    const kept: DeletedRoutine = { routine: { ...r, history: undefined, host: undefined } as never, history: [rec(), rec({ id: "run0" })] };
    const del = vi.spyOn(api, "deleteRoutine").mockResolvedValue(kept);
    const restore = vi.spyOn(api, "restoreRoutine").mockResolvedValue();
    const v = await open([r]);
    await click(byLabel("More for Weekly vendor check", v.root));
    await click(menuItem("Weekly vendor check", "Delete…"));
    const dialog = must(document.querySelector('[role="dialog"]'));
    await click(byText("Delete routine", dialog));
    expect(del).toHaveBeenCalledTimes(1);
    expect(must(del.mock.calls[0])[0].id).toBe("rt_a");
    expect(v.toast).toHaveBeenCalledWith("Deleted “Weekly vendor check”", UNDO);
    expect(data.refresh).toHaveBeenCalled();
    await v.command({ name: "toast.action", args: { action: UNDO } });
    expect(restore).toHaveBeenCalledWith(kept);
    expect(v.toast).toHaveBeenCalledWith("Restored “Weekly vendor check”");
    // Undo works once: a second press of a stale toast does nothing.
    await v.command({ name: "toast.action", args: { action: UNDO } });
    expect(restore).toHaveBeenCalledTimes(1);
    await v.close();
  });

  it("a delete that fails says why and offers no Undo", async () => {
    vi.spyOn(api, "deleteRoutine").mockRejectedValue(new Error("Could not remove the schedule."));
    const restore = vi.spyOn(api, "restoreRoutine");
    const v = await open([row("rt_a", "Weekly vendor check")]);
    await click(byLabel("More for Weekly vendor check", v.root));
    await click(menuItem("Weekly vendor check", "Delete…"));
    await click(byText("Delete routine", must(document.querySelector('[role="dialog"]'))));
    expect(v.root.textContent).toContain("Could not remove the schedule.");
    await v.command({ name: "toast.action", args: { action: UNDO } });
    expect(restore).not.toHaveBeenCalled();
    await v.close();
  });

  it.each(["routine", "history"] as const)("keeps a routine until its complete %s can be read for Undo", async blocked => {
    const shown = row("rt_a", "Shown", [rec()]);
    const saved = { ...shown, label: "Stored" };
    const history = [rec(), rec({ id: "older" })];
    let readable = false;
    vi.spyOn(mini.kv, "get").mockImplementation((async (key: string) => {
      if (!readable && key === KEY[blocked] + shown.id) throw new Error("Fixture storage unavailable");
      return key.startsWith(KEY.routine) ? saved : history;
    }) as never);
    const remove = vi.spyOn(api, "removeRoutine").mockResolvedValue();
    await expect(api.deleteRoutine(shown)).rejects.toThrow("Nothing was deleted");
    expect(remove).not.toHaveBeenCalled();

    readable = true;
    const receipt = await api.deleteRoutine(shown);
    expect(receipt.routine.label).toBe("Stored");
    expect(receipt.history).toEqual(history);
    expect(remove).toHaveBeenCalledExactlyOnceWith(shown.id);
  });

  it("api.deleteRoutine keeps the stored routine and the whole history; restoreRoutine schedules it again and writes the history back", async () => {
    const kv = new Map<string, unknown>([[`${KEY.routine}rt_a`, { ...row("rt_a", "Stored", [], { enabled: false }), history: undefined }], [`${KEY.history}rt_a`, [rec(), rec({ id: "older" })]]]);
    vi.spyOn(mini.kv, "get").mockImplementation((async (k: string) => kv.get(k) ?? null) as never);
    vi.spyOn(mini.kv, "set").mockImplementation((async (k: string, val: unknown) => { kv.set(k, val); }) as never);
    vi.spyOn(mini.kv, "delete").mockImplementation((async (k: string) => { kv.delete(k); }) as never);
    const caps: [string, unknown][] = [];
    vi.spyOn(mini, "cap").mockImplementation((async (_c: string, op: string, a: { id: string }) => { caps.push([op, a.id]); return { schedule: { id: a.id, nextAt: null, runs: 0, describe: "", enabled: false } }; }) as never);
    const d = await api.deleteRoutine(row("rt_a", "Shown", [rec()]));
    expect(d.routine).toMatchObject({ id: "rt_a", label: "Stored" });
    expect(d.history.map((h) => h.id)).toEqual(["run1", "older"]);
    expect(kv.has(`${KEY.routine}rt_a`)).toBe(false);
    expect(kv.has(`${KEY.history}rt_a`)).toBe(false);
    expect(caps).toContainEqual(["remove", "rt_a"]);
    await api.restoreRoutine(d);
    expect(kv.get(`${KEY.routine}rt_a`)).toMatchObject({ id: "rt_a", label: "Stored", enabled: false });
    expect((kv.get(`${KEY.history}rt_a`) as RunRecord[]).map((h) => h.id)).toEqual(["run1", "older"]);
    expect(caps.at(-1)).toEqual(["set", "rt_a"]);
  });
});

describe("AGT-65: a failed routine's row", () => {
  it("names the step that failed and its reason from the run record", () => {
    expect(runFailure(failedRun)).toEqual({ step: 2, label: "Read folder", action: "files.read.v1", reason: "Folder not found: ~/Finance/2026-12" });
    expect(runFailure(rec({ status: "error", error: "The recipe was deleted." }))).toEqual({ reason: "The recipe was deleted." });
    expect(runFailure(rec({ status: "partial", steps: [{ action: "x.v1", status: "denied", ms: 1 }] }))).toMatchObject({ step: 1, denied: true, reason: "It was not allowed." });
    expect(runFailure(rec())).toBeNull();
    expect(runFailure(rec({ status: "partial", steps: [{ action: "x.v1", status: "skipped", error: "needs Full mode", ms: 0 }] }))).toBeNull();
    expect(runFailure(rec({ status: "handoff" }))).toBeNull();
    expect(runFailure(undefined)).toBeNull();
  });

  it("offers Run again, opens to the failed step and why, and Run again runs it; a routine that did not fail keeps Run now", async () => {
    const runNow = vi.spyOn(api, "runNow").mockResolvedValue({ started: true, record: rec({ summary: "Ran again: 3 vendors flagged" }) });
    const v = await open([row("rt_a", "Weekly vendor check", [failedRun]), row("rt_b", "Standup digest", [rec({ routineId: "rt_b" })])]);
    expect(byLabel("Run again: Weekly vendor check", v.root)?.textContent).toBe("Run again");
    expect(byLabel("Run now: Standup digest", v.root)?.textContent).toBe("Run now");
    expect(v.root.querySelector(".rc-fail")).toBeNull();
    await click(byLabel("Show history of Weekly vendor check", v.root));
    const fail = v.root.querySelector('[aria-label="Why Weekly vendor check did not finish"]');
    expect(fail?.textContent).toContain("Step 2 failed: Read folder");
    expect(fail?.textContent).toContain("Folder not found: ~/Finance/2026-12");
    expect(fail?.textContent).toContain("files.read.v1");
    await click(byText("Run again", must(fail)));
    expect(runNow).toHaveBeenCalledWith("rt_a");
    // Its history opened at the run and says how it went: no pop-up says it again.
    expect(v.root.querySelector('[aria-label="History of Weekly vendor check"]')).not.toBeNull();
    expect(v.toast).not.toHaveBeenCalled();
    await click(byLabel("Show history of Standup digest", v.root));
    expect(v.root.querySelector('[aria-label="Why Standup digest did not finish"]')).toBeNull();
    await v.close();
  });

  it("the row's menu says Run again too", async () => {
    const v = await open([row("rt_a", "Weekly vendor check", [failedRun])]);
    await click(byLabel("More for Weekly vendor check", v.root));
    expect(menuItem("Weekly vendor check", "Run again")).toBeTruthy();
    expect(menuItem("Weekly vendor check", "Run now")).toBeUndefined();
    await v.close();
  });
});

describe("AGT-67: the event trigger picker", () => {
  it("groups the known events by app, in words, and the search narrows by words, name or app", () => {
    const all = eventGroups(KNOWN_EVENTS);
    expect(all.map((g) => g.app)).toEqual(["Bills", "Board", "Browser", "Focus", "Keep in touch", "Mini", "Schedule", "Spending", "Trips"]);
    expect(all.find((g) => g.app === "Board")?.items.map((i) => i.event)).toEqual(["teamboard.task.assigned", "teamboard.task.done", "teamboard.task.moved"]);
    expect(eventGroups(KNOWN_EVENTS, "moves").flatMap((g) => g.items.map((i) => i.event))).toEqual(["teamboard.task.moved"]);
    expect(eventGroups(KNOWN_EVENTS, "portal")).toEqual([]); // no app sends one, so none is offered
    expect(eventGroups(["a.b", "a.b", " ", "files.pdf.added"]).flatMap((g) => g.items.map((i) => i.label))).toEqual(["a.b", "files.pdf.added"]);
  });

  async function picker(value: string, events?: readonly string[]) {
    const onChange = vi.fn();
    const root = document.createElement("div"); document.body.append(root);
    const draw = (v: string) => act(() => render(<EventTrigger value={v} events={events} onChange={(x) => { onChange(x); void draw(x); }} />, root));
    await draw(value);
    return { root, onChange, close: async () => { await act(() => render(null, root)); root.remove(); } };
  }
  const eventName = (root: ParentNode) => {
    const label = [...root.querySelectorAll("label")].find((l) => l.textContent === "Event name");
    return label ? root.querySelector<HTMLInputElement>(`input[id="${label.getAttribute("for")}"]`) : null;
  };
  const typeIn = async (input: HTMLInputElement, text: string) => act(() => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); });

  it("picks an app event from its group", async () => {
    const p = await picker("");
    expect(p.root.textContent).toContain("No event");
    await click(byText("Choose an event", p.root));
    const team = must(p.root.querySelector<HTMLElement>('[role="group"][aria-label="Board"]'));
    expect([...team.querySelectorAll(".rc-evt-opt span")].map((s) => s.textContent)).toEqual(["A task is given to a bot", "A task is done", "A task moves to another column"]);
    await click(buttons(team).find((b) => b.textContent?.includes("A task moves")));
    expect(p.onChange).toHaveBeenLastCalledWith("teamboard.task.moved");
    expect(p.root.textContent).toContain("Board · A task moves to another column");
    expect(p.root.querySelector(".rc-evt-pick")).toBeNull();
    await p.close();
  });

  it("searches, and keeps an event that is not listed as free text", async () => {
    const p = await picker("", [...KNOWN_EVENTS, "acme.one", "acme.two", "acme.three"]); // enough of them for a search
    await click(byText("Choose an event", p.root));
    const told = p.root.querySelector('.rc-evt .sr-only[role="status"]');
    await typeIn(must(p.root.querySelector<HTMLInputElement>('input[aria-label="Search events"]')), "invoice");
    expect(p.root.textContent).toContain("No listed event matches “invoice”.");
    expect(told?.textContent).toBe("No listed event matches “invoice”."); // told while the keyboard is in the field
    expect(byText("Use “invoice”", p.root)).toBeUndefined(); // not an event name
    await typeIn(must(p.root.querySelector<HTMLInputElement>('input[aria-label="Search events"]')), "files.pdf.added");
    await click(byText("Use “files.pdf.added”", p.root));
    expect(p.onChange).toHaveBeenLastCalledWith("files.pdf.added");
    expect(eventName(p.root)?.value).toBe("files.pdf.added");
    await p.close();
  });

  it("Another event… opens a field for any name, and No event clears it", async () => {
    const p = await picker("teamboard.task.assigned");
    await click(byText("Change", p.root));
    await click(byText("Another event…", p.root));
    expect(p.onChange).toHaveBeenLastCalledWith("");
    const field = must(eventName(p.root));
    await typeIn(field, "mail.received");
    expect(p.onChange).toHaveBeenLastCalledWith("mail.received");
    await click(byText("Change", p.root));
    await click(byText("No event", p.root));
    expect(p.onChange).toHaveBeenLastCalledWith("");
    expect(eventName(p.root)).toBeNull();
    await p.close();
  });
});

it("does not delete or save a routine twice while a pause write is in flight", async () => {
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const save = vi.spyOn(api, "saveRoutine").mockImplementation(async (draft) => {
    await pending;
    return { id: draft.id, nextAt: null, runs: 0, describe: "Daily", enabled: false };
  });
  const routine = row("rt_a", "Weekly vendor check");
  const del = vi.spyOn(api, "deleteRoutine").mockResolvedValue({ routine, history: [] });
  const v = await open([routine]);
  try {
    await click(byLabel("More for Weekly vendor check", v.root));
    const chooseDelete = must(menuItem("Weekly vendor check", "Delete…"));
    const pause = must(byLabel("Run Weekly vendor check on its schedule", v.root));
    await act(() => { pause.click(); pause.click(); chooseDelete.click(); });
    expect({ writes: save.mock.calls.length, deleteReview: !!document.querySelector('[role="dialog"]') }).toEqual({ writes: 1, deleteReview: false });
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "rt_a", enabled: false }));
    expect(pause.disabled).toBe(true);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(del).not.toHaveBeenCalled();

    await act(async () => { finish(); await pending; });
    await vi.waitFor(() => expect(pause.disabled).toBe(false));
    const more = byLabel("More for Weekly vendor check", v.root);
    if (more?.getAttribute("aria-expanded") !== "true") await click(more);
    await click(menuItem("Weekly vendor check", "Delete…"));
    await click(byText("Delete routine", must(document.querySelector('[role="dialog"]'))));
    expect(del).toHaveBeenCalledTimes(1);
  } finally { finish(); await v.close(); }
});

it("does not switch away from the routine history picked during another run", async () => {
  let finish!: (out: Awaited<ReturnType<typeof api.runNow>>) => void;
  const pending = new Promise<Awaited<ReturnType<typeof api.runNow>>>(resolve => { finish = resolve; });
  vi.spyOn(api, "runNow").mockReturnValue(pending);
  const v = await open([row("rt_a", "Daily build"), row("rt_b", "Weekly notes")]);
  try {
    await click(byLabel("Run now: Daily build", v.root));
    await click(byLabel("Show history of Weekly notes", v.root));
    expect(v.root.querySelector('[aria-label="History of Weekly notes"]')).not.toBeNull();
    await act(async () => { finish({ started: true, record: rec({ summary: "Fixture complete" }) }); await pending; });
    expect(v.toast).toHaveBeenCalledWith("Daily build: Fixture complete");
    expect(data.refresh).toHaveBeenCalled();
    expect(v.root.querySelector('[aria-label="History of Weekly notes"]')).not.toBeNull();
    expect(v.root.querySelector('[aria-label="History of Daily build"]')).toBeNull();
  } finally { finish({ started: true, record: rec() }); await v.close(); }
});

it("refreshes a saved schedule and distinguishes an unconfirmed immediate run from a failed save", async () => {
  const routine = row("rt_a", "Weekly vendor check");
  const save = vi.spyOn(api, "saveRoutine").mockResolvedValue({ id: "rt_a", nextAt: null, runs: 0, describe: "Daily 09:00", enabled: true });
  const fire = vi.spyOn(api, "runNow").mockRejectedValue(new Error("Connection was lost."));
  const onSaved = vi.fn();
  const onClose = vi.fn();
  const root = document.createElement("div"); document.body.append(root);
  try {
    await act(() => render(<RoutineSheet recipe={{ ...must(BUILTIN[0]), inputs: [] }} routine={routine} actions={[]} installed={new Set()} onSaved={onSaved} onClose={onClose} />, root));
    await click(byText("Run now", must(document.querySelector('[role="dialog"][aria-label="Routine"]'))));
    expect(save).toHaveBeenCalledTimes(1);
    expect(fire).toHaveBeenCalledExactlyOnceWith("rt_a");
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain("Routine saved. Could not confirm the immediate run: Connection was lost. Check the run history before trying again.");
    expect(onClose).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root)); root.remove();
  }
});

it("can turn off waiting for Focus on an existing heartbeat schedule", async () => {
  const routine = row("rt_a", "Weekly vendor check", [], {
    kind: "heartbeat", heartbeat: { conversationId: "fixture-chat", prompt: "Review the queue" }, respectFocus: true,
  });
  vi.spyOn(mini, "call").mockResolvedValue({ conversations: [{ id: "fixture-chat", title: "Fixture chat" }] });
  const save = vi.spyOn(api, "saveRoutine").mockRejectedValue(new Error("Fixture captures draft without saving"));
  const root = document.createElement("div"); document.body.append(root);
  try {
    await act(() => render(<HeartbeatSheet routine={routine} onSaved={vi.fn()} onClose={vi.fn()} />, root));
    const dialog = must(document.querySelector('[role="dialog"][aria-label="Chat routine"]'));
    const focus = [...dialog.querySelectorAll("label")].find(label => label.textContent?.includes("Wait for Focus to end"))?.querySelector('input[type="checkbox"]') as HTMLInputElement | undefined;
    expect(must(focus).checked).toBe(true);
    await click(focus);
    expect(must(focus).checked).toBe(false);
    await click(byText("Save", dialog));
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0]).toMatchObject({ id: routine.id, heartbeat: routine.heartbeat });
    expect(save.mock.calls[0]?.[0].respectFocus).toBeUndefined();
  } finally {
    await act(() => render(null, root)); root.remove();
  }
});

it.each(["known", "manual"] as const)("does not label a replacement heartbeat chat with the old title (%s)", async replacement => {
  const routine = row("rt_a", "Weekly vendor check", [], {
    kind: "heartbeat", heartbeat: { conversationId: "old-chat", chatTitle: "Old vendor discussion", prompt: "Review the queue" },
  });
  const list = vi.spyOn(mini, "call");
  if (replacement === "known") list.mockResolvedValue({ conversations: [
    { id: "old-chat", title: "Old vendor discussion" }, { id: "new-chat", title: "Release discussions" },
  ] });
  else list.mockRejectedValue(new Error("Chat list unavailable"));
  const save = vi.spyOn(api, "saveRoutine").mockRejectedValue(new Error("Fixture captures draft without saving"));
  const root = document.createElement("div"); document.body.append(root);
  try {
    await act(() => render(<HeartbeatSheet routine={routine} onSaved={vi.fn()} onClose={vi.fn()} />, root));
    const dialog = must(document.querySelector('[role="dialog"][aria-label="Chat routine"]'));
    if (replacement === "known") {
      const picker = () => [...dialog.querySelectorAll("select")].find(select => Array.from(select.options).some(o => o.value === "new-chat"));
      await vi.waitFor(() => expect(picker()).toBeTruthy());
      const chat = must(picker());
      await act(() => { chat.value = "new-chat"; chat.dispatchEvent(new Event("change", { bubbles: true })); });
    } else {
      const advanced = () => buttons(dialog).find(b => b.textContent?.includes("Advanced: enter chat ID"));
      await vi.waitFor(() => expect(advanced()).toBeTruthy());
      await click(advanced());
      const chat = must(dialog.querySelector<HTMLInputElement>('input[placeholder="conv_…"]'));
      await act(() => { chat.value = "new-chat"; chat.dispatchEvent(new Event("input", { bubbles: true })); });
    }
    await click(byText("Save", dialog));
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0].heartbeat).toEqual({
      conversationId: "new-chat", prompt: "Review the queue", ...(replacement === "known" ? { chatTitle: "Release discussions" } : {}),
    });
  } finally {
    await act(() => render(null, root)); root.remove();
  }
});

it.each(["run", "delete"] as const)("does not overlap running and deleting a routine when %s starts first", async first => {
  const routine = row("rt_a", "Daily build");
  let settle!: (error: Error) => void;
  const held = new Promise<never>((_, reject) => { settle = reject; });
  void held.catch(() => {});
  const run = vi.spyOn(api, "runNow").mockReturnValue(held);
  const remove = vi.spyOn(api, "deleteRoutine").mockReturnValue(held);
  const v = await open([routine]);
  try {
    await click(byLabel("More for Daily build", v.root));
    await click(menuItem("Daily build", "Delete…"));
    const confirm = must(byText("Delete routine", must(document.querySelector('[role="dialog"]'))));
    const runNow = must(byLabel("Run now: Daily build", v.root));
    await act(() => {
      if (first === "run") { runNow.click(); confirm.click(); }
      else { confirm.click(); runNow.click(); }
    });
    expect(run).toHaveBeenCalledTimes(first === "run" ? 1 : 0);
    expect(remove).toHaveBeenCalledTimes(first === "delete" ? 1 : 0);
    if (first === "run") expect(confirm.disabled).toBe(true);
    await act(async () => { settle(new Error("Fixture refused the operation")); await held.catch(() => {}); });
    expect(byLabel("Run now: Daily build", v.root)?.disabled).toBe(false);
    if (first === "run") expect(confirm.disabled).toBe(false);
  } finally { settle(new Error("Fixture released")); await v.close(); }
});

it("routes Run now in the routine editor through the scheduler and reports a skipped overlap", async () => {
  const routine = row("rt_a", "Weekly vendor check");
  const save = vi.spyOn(api, "saveRoutine").mockResolvedValue({ id: "rt_a", nextAt: null, runs: 0, describe: "Daily 09:00", enabled: true });
  const direct = vi.spyOn(api, "fire").mockResolvedValue(rec());
  const schedule = vi.spyOn(api, "runNow").mockResolvedValue({ started: false, skipped: true, reason: "already_running" });
  const onSaved = vi.fn();
  const root = document.createElement("div"); document.body.append(root);
  try {
    await act(() => render(<RoutineSheet recipe={{ ...must(BUILTIN[0]), inputs: [] }} routine={routine} actions={[]} installed={new Set()} onSaved={onSaved} onClose={vi.fn()} />, root));
    await click(byText("Run now", must(root.querySelector('[role="dialog"][aria-label="Routine"]'))));
    expect(save).toHaveBeenCalledTimes(1);
    expect(direct).not.toHaveBeenCalled();
    expect(schedule).toHaveBeenCalledExactlyOnceWith(routine.id);
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(root.textContent).toContain("Routine saved. It is already running, so no second run was started.");
    expect(root.textContent).not.toContain("2/2 steps done");
  } finally {
    await act(() => render(null, root)); root.remove();
  }
});

it("uses the narrowed recipe-action permission when Run now follows the checkbox in the same frame", async () => {
  const action = "notes.list.v1";
  const recipe = { ...must(BUILTIN[0]), inputs: [], actions: [action], steps: [{ action }] };
  const actions = [{ id: action, appId: "notes", title: "Read notes", sideEffect: "none" as const }];
  const routine = row("rt_a", "Weekly digest", [], { recipeId: recipe.id });
  const saved = new Map<string, Routine>();
  const save = vi.spyOn(api, "saveRoutine").mockImplementation(async (draft) => {
    saved.set(draft.id, draft);
    return { id: draft.id, nextAt: null, runs: 0, describe: "Daily 09:00", enabled: true };
  });
  const outcomes = vi.fn();
  const run = vi.spyOn(api, "runNow").mockImplementation(async (id) => {
    outcomes(planSteps(recipe, must(saved.get(id)).allow, actions).map(step => step.fate));
    return { started: true };
  });
  const root = document.createElement("div"); document.body.append(root);
  try {
    await act(() => render(<RoutineSheet recipe={recipe} routine={routine}
      actions={actions}
      installed={new Set()} onSaved={vi.fn()} onClose={vi.fn()} />, root));
    const sheet = must(root.querySelector('[role="dialog"][aria-label="Routine"]'));
    const label = [...sheet.querySelectorAll("label")].find(el => el.textContent?.includes("Read notes"));
    const permission = must(label?.querySelector("input"));
    expect(permission.checked).toBe(true);
    await act(async () => { permission.click(); must(byText("Run now", sheet)).click(); });
    expect(permission.checked).toBe(false);
    expect(run).toHaveBeenCalledExactlyOnceWith(routine.id);
    expect(outcomes).toHaveBeenCalledExactlyOnceWith(["notAllowed"]);
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: routine.id, allow: ["-"] }));
  } finally {
    await act(() => render(null, root)); root.remove();
  }
});

describe("a routine's row in words", () => {
  it("says a failure once, and offers Edit rather than Edit inputs when there are none", async () => {
    const none = must(BUILTIN.find((r) => r.inputs.length === 0)).id;
    const v = await open([row("rt_a", "Weekly numbers", [rec({ status: "error", summary: "Failed: numbers.csv no longer exists.", steps: [{ action: "files.read.v1", label: "Read numbers", status: "error", error: "numbers.csv no longer exists.", ms: 1 }] })], { recipeId: none })]);
    try {
      await click(byLabel("Show history of Weekly numbers", v.root));
      expect(v.root.querySelector(".rc-hist .sum")?.textContent).toBe("numbers.csv no longer exists.");
      expect(byText("Edit", must(v.root.querySelector<HTMLElement>(".rc-fail")))).toBeDefined();
      expect(byText("Edit inputs", v.root)).toBeUndefined();
    } finally { await v.close(); }
  });
});
it("a closed row says why its last run stopped and offers the one step that puts it right", async () => {
  const closed = rec({ id: "run2", status: "error", summary: "Failed", steps: [{ action: "browser.navigate.v1", label: "Open page", status: "denied", error: "Browser did not answer within 30 s. Is its view open?", ms: 4 }] });
  const v = await open([row("rt_a", "Plant shop page", [closed]), row("rt_b", "Vendors", [failedRun]), row("rt_c", "Fine", [rec()])]);
  const openView = vi.fn();
  (mini.ui as unknown as { openView: unknown }).openView = openView;
  const lines = () => [...v.root.querySelectorAll(".rc-row-fix")];
  expect(lines().map((l) => l.querySelector("span")?.textContent)).toEqual(["Browser was not open, so it could not do this.", "Folder not found: ~/Finance/2026-12"]);
  await click(byText("Open Browser", v.root));
  expect(openView).toHaveBeenCalledWith({ app: "dev.mini.browser", view: "main" });
  expect(byLabel("Run Vendors again", v.root)).toBeTruthy();
  // The open row says it in full, once.
  await click(byLabel("Show history of Plant shop page", v.root));
  expect(lines()).toHaveLength(1);
  expect(v.root.querySelector(".rc-fail-why")?.textContent).toBe("Browser was not open, so it could not do this.");
  await v.close();
});

it("names the chat a routine continues, also one the Agent made and one renamed since", async () => {
  vi.spyOn(api, "chatNames").mockResolvedValue({ c_1: "Scout", c_2: "Ops, new name" });
  const chat = (id: string, conversationId: string, chatTitle?: string) => row(id, id, [], { kind: "heartbeat", recipeId: "", heartbeat: { conversationId, prompt: "Look around", ...(chatTitle ? { chatTitle } : {}) } });
  const v = await open([chat("rt_1", "c_1"), chat("rt_2", "c_2", "Ops"), chat("rt_3", "c_gone", "Kept"), chat("rt_4", "c_gone2")]);
  await vi.waitFor(() => expect(v.root.textContent).toContain("Scout: Look around"));
  for (const words of ["Ops, new name: Look around", "Kept: Look around", "A chat: Look around"]) expect(v.root.textContent).toContain(words);
  await v.close();
});
