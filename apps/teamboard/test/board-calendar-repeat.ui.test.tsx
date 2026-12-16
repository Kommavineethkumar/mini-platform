// @vitest-environment happy-dom
// The Board with its Calendar view and repeating tasks, as a person meets them: the board opens on Board as before, Calendar is
// one click away and opens a task; on the personal board a task can repeat, and finishing it adds the next one. An
// organisation's board does not offer Repeat (the portal keeps no rule).
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { dayString } from "../src/core";
import type { Task } from "../src/core";
import { addDays, shortDay } from "../src/plan";
import { personalApi, personalKey, seedState } from "../src/personal";
import type { PersonalState } from "../src/personal";
import { TaskSheet } from "../src/TaskSheet";

const sdk = vi.hoisted(() => {
  const kv = new Map<string, unknown>();
  return {
    kv,
    mini: {
      context: { workspace: "local:ws_cal" },
      view: { id: "main", params: undefined as unknown, slot: "full-page" },
      kv: {
        get: vi.fn(async (key: string, _ws?: string) => (kv.has(key) ? JSON.parse(JSON.stringify(kv.get(key))) : undefined)),
        set: vi.fn(async (key: string, value: unknown, _ws?: string) => { kv.set(key, JSON.parse(JSON.stringify(value))); }),
      },
      ui: { openView: vi.fn(), toast: vi.fn(), toastError: vi.fn(), setTitle: vi.fn() },
      call: vi.fn(async (_action: string, _args?: unknown): Promise<unknown> => ({})),
      on: vi.fn((_type: string, _cb: (value: boolean) => void) => () => {}),
      onActive: vi.fn(() => () => {}),
      sidebar: { on: () => () => {}, set: vi.fn(async () => {}) },
      portal: { request: vi.fn(async () => { throw new Error("the portal must not be called on a personal board"); }) },
    },
  };
});
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: sdk.mini }));

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing value"); return v; };
const WS = "local:ws_cal";
const today = dayString(new Date());
const host = document.createElement("div");
document.body.append(host);

/** The seeded board plus one task due today that repeats every week. */
function seed(): Task {
  const s = seedState(WS, Date.now() - 1000);
  const t: Task = { ...must(s.tasks[0]), id: "tsk_water", title: "Water the plants", notes: "", due: today, order: 9, labels: [], repeat: { every: "weekly", anchor: today } };
  sdk.kv.set(personalKey(WS), { ...s, seq: s.seq + 1, tasks: [...s.tasks, t] } satisfies PersonalState);
  return t;
}
const tab = (name: string) => [...host.querySelectorAll<HTMLButtonElement>('[role="tablist"][aria-label="View"] [role="tab"]')].find((b) => b.textContent?.trim() === name) as HTMLButtonElement;
const stored = () => (sdk.kv.get(personalKey(WS)) as PersonalState).tasks.filter((t) => t.title === "Water the plants");

describe("Board: Calendar view and repeating tasks", () => {
  afterEach(() => { render(null, host); sdk.kv.clear(); vi.clearAllMocks(); });

  it("opens on Board as before; Calendar is offered beside Table and Timeline and opens a task from its due date", async () => {
    seed();
    const { Board } = await import("../src/Board");
    await act(async () => { render(h(Board, { ctx: { workspace: WS } }), host); });
    await vi.waitFor(() => expect(host.querySelectorAll(".col [data-task]").length).toBe(4));
    expect([...host.querySelectorAll('[role="tablist"][aria-label="View"] [role="tab"]')].map((b) => b.textContent?.trim())).toEqual(["Board", "Table", "Timeline", "Calendar"]);
    expect(tab("Board").getAttribute("aria-selected")).toBe("true");
    expect(host.querySelector(".cv")).toBeNull();
    // the card says it repeats
    expect(host.querySelector('.col [data-task="tsk_water"] .due')?.textContent).toContain("repeats every week");

    await act(async () => { tab("Calendar").click(); });
    const pill = await vi.waitFor(() => {
      const b = host.querySelector<HTMLButtonElement>(`.cv [data-day="${today}"] [data-task="tsk_water"]`);
      return must(b);
    });
    expect(host.querySelector(".col")).toBeNull();
    await act(async () => { pill.click(); });
    await vi.waitFor(() => expect(document.querySelector<HTMLInputElement | HTMLTextAreaElement>(".mini-sheet .sheet-title")?.value ?? document.querySelector(".mini-sheet")?.textContent).toContain("Water the plants"));
  });

  it("personal board: the task says how it repeats, and finishing it adds the next one, said in words", async () => {
    seed();
    const { Board } = await import("../src/Board");
    await act(async () => { render(h(Board, { ctx: { workspace: WS } }), host); });
    const card = await vi.waitFor(() => { const c = host.querySelector<HTMLButtonElement>('.col [data-task="tsk_water"]'); return must(c); });
    await act(async () => { card.click(); });
    const repeat = await vi.waitFor(() => { const s = document.querySelector<HTMLSelectElement>("#ts-repeat"); return must(s); });
    expect(repeat.value).toBe("weekly");
    expect([...repeat.options].map((o) => o.textContent)).toEqual(["Does not repeat", "Every day", "Every week", "Every month", "Every year"]);
    const next = addDays(today, 7);
    expect(repeat.parentElement?.querySelector(".hint")?.textContent).toContain(`When you finish it, the next one is added, due ${shortDay(next)}`);

    const status = must(document.querySelector<HTMLSelectElement>("#ts-col"));
    await act(async () => { status.value = "done"; status.dispatchEvent(new Event("change", { bubbles: true })); });
    const save = must([...document.querySelectorAll<HTMLButtonElement>(".mini-sheet button")].find((b) => b.textContent?.trim() === "Save"));
    await act(async () => { save.click(); });
    await vi.waitFor(() => expect(stored().map((t) => [t.column, t.due, t.repeat?.every])).toEqual([["done", today, undefined], ["todo", next, "weekly"]]));
    // the next one is on the board without a reload, and the person is told
    await vi.waitFor(() => expect([...host.querySelectorAll(".col [data-task] .t-title")].filter((n) => n.textContent === "Water the plants")).toHaveLength(2));
    expect(sdk.mini.ui.toast).toHaveBeenCalledWith(`Water the plants repeats: the next one is in To do, due ${shortDay(next)}.`);
    expect(sdk.mini.portal.request).not.toHaveBeenCalled();
  });

  it("personal board: Undo after finishing a repeating task leaves one open task that still repeats", async () => {
    seed();
    const { Board } = await import("../src/Board");
    await act(async () => { render(h(Board, { ctx: { workspace: WS } }), host); });
    const card = () => must(host.querySelector<HTMLElement>('.col [data-task="tsk_water"]'));
    await vi.waitFor(() => card());
    const right = async () => { await act(async () => { card().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true, cancelable: true })); }); };
    const column = stored()[0]?.column;
    await right();
    await vi.waitFor(() => expect(stored()[0]?.column).not.toBe(column));
    if (stored()[0]?.column !== "done") await right();
    await vi.waitFor(() => expect(stored().map((t) => t.column)).toEqual(["done", "todo"]));
    await vi.waitFor(() => expect([...host.querySelectorAll(".col [data-task] .t-title")].filter((n) => n.textContent === "Water the plants")).toHaveLength(2));
    const undo = await vi.waitFor(() => must(host.querySelector<HTMLButtonElement>(".tb-undo-btn")));
    await act(async () => { undo.click(); });
    await vi.waitFor(() => expect(stored().map((t) => [t.id, t.column === "done", t.repeat?.every])).toEqual([["tsk_water", false, "weekly"]]));
    // the next one leaves the board without a reload, the card says it repeats again, and the person is told
    await vi.waitFor(() => expect([...host.querySelectorAll(".col [data-task] .t-title")].filter((n) => n.textContent === "Water the plants")).toHaveLength(1));
    await vi.waitFor(() => expect(host.querySelector('.col [data-task="tsk_water"] .due')?.textContent).toContain("repeats every week"));
    expect(sdk.mini.ui.toast).toHaveBeenCalledWith("Water the plants is open again and still repeats: the next one was taken away.");
  });

  it("Repeat is offered once the task has a due date, on the personal board only", async () => {
    const store = new Map<string, unknown>();
    const api = personalApi({ get: async <T,>(key: string) => structuredClone(store.get(key)) as T | undefined, set: async (key, value) => { store.set(key, structuredClone(value)); } }, { workspace: "local:fixture" });
    const undated = await api.createTask({ title: "No date yet" });
    const dated = await api.createTask({ title: "Dated", due: "2026-12-20" });
    const data = await api.board();
    const root = document.body.appendChild(document.createElement("div"));
    const show = (task: Task, personal: boolean) => act(async () => {
      render(h(TaskSheet, { key: `${task.id}${personal}`, task, data: { ...data, board: { ...data.board, personal } }, api, today: "2026-12-16", meId: "me", agents: [],
        onClose: () => {}, onSaved: () => {}, onCommented: () => {}, onDeleted: () => {} }), root);
    });
    try {
      await show(dated, true);
      expect(root.querySelector("#ts-repeat")).not.toBeNull();
      await show(undated, true);
      expect(root.querySelector("#ts-repeat")).toBeNull();
      await show(dated, false);
      expect(root.querySelector("#ts-repeat")).toBeNull();
    } finally { await act(async () => { render(null, root); }); root.remove(); }
  });
});
