// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { SurfaceShown } from "../src/core/surface";
import type { Run, Step } from "../src/core/types";
import { SurfaceCard } from "../src/ui/SurfaceCard";

// SurfaceCard only borrows a decorative dot. Leave the unrelated request UI and run metrics out of this passive mount.
vi.mock("../src/ui/AskCard", () => ({ Dot: () => null }));
vi.mock("../src/ui/agents/family", () => ({
  tookWords: () => { throw new Error("A read-only table must not ask for run metrics"); },
}));

const surfaceId = "fixture-read-only-table";
const chatId = "fixture-table-chat";

function table(title: string, rows: { color: string; state: string }[]): SurfaceShown {
  return {
    surfaceId,
    title,
    wait: false,
    components: [{
      id: "root",
      component: "Table",
      columns: [{ key: "color", title: "Color" }, { key: "state", title: "State" }],
      rows: { "@path": "/rows" },
    }],
    dataModel: { rows },
  };
}

function step(id: string, surface: SurfaceShown): Step {
  return {
    id, kind: "tool", virtual: "surface", title: surface.title, surface, status: "ok",
    startedAt: 1_000, endedAt: 1_200,
  };
}

function snapshot(run: Run) {
  return {
    conv: { id: chatId, lastRunId: run.id, items: [{ kind: "run", runId: run.id }] },
    session: { running: false, queue: [] }, runs: { [run.id]: run },
  };
}

function expectTable(root: HTMLElement, title: string, rows: string[][]) {
  const card = root.querySelector("section.surface-card");
  if (!card) throw new Error("The passive SurfaceCard was not rendered");
  expect(root.querySelectorAll("section.surface-card")).toHaveLength(1);
  expect(card.getAttribute("aria-label")).toBe(`The agent shows: ${title}`);
  expect(card.hasAttribute("data-closed")).toBe(true);
  expect(card.querySelector("fieldset.surface-body[disabled]")).not.toBeNull();
  expect(card.querySelectorAll("table")).toHaveLength(1);
  expect([...card.querySelectorAll("thead th")].map((cell) => cell.textContent)).toEqual(["Color", "State"]);
  expect([...card.querySelectorAll("tbody tr")].map((row) => [...row.querySelectorAll("td")].map((cell) => cell.textContent))).toEqual(rows);
  expect(card.querySelector("button, input, select, textarea, a, tbody tr[data-clickable]")).toBeNull();
  expect(card.textContent).not.toMatch(/waiting for|next message|you pressed/i);
}

it("draws only the revised read-only table when a later step replaces it in the same Agent run", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const denied = vi.fn((): never => { throw new Error("The passive table must never settle, send, invoke, or fetch"); });
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(denied);
  const observers = new Set<() => void>();
  const before = table("First sample table", [{ color: "Amber", state: "Parked" }, { color: "Blue", state: "Ready" }]);
  const after = table("Revised sample table", [{ color: "Green", state: "Ready" }, { color: "White", state: "Parked" }]);
  const first = step("fixture-first-step", before);
  const second = step("fixture-later-step", after);
  const run: Run = {
    id: "fixture-table-run", conversationId: chatId, title: "Fictional table answer", prompt: "",
    status: "done", startedAt: 1_000, endedAt: 1_200, maxSteps: 2, mode: "ask", research: false,
    segments: [], grantsUsed: [], sources: [], tokens: { inputTokens: 0, outputTokens: 0 }, origin: "ui", steps: [first],
  };
  const revised: Run = {
    ...run, endedAt: 1_400,
    steps: [{ ...first, surface: { ...before, components: [], dataModel: {}, replaced: true } }, second],
  };
  let current = snapshot(run);
  const waiting = vi.fn((id: string) => {
    expect(id).toBe(surfaceId);
    return false;
  });
  const fake = {
    get state() { return current; },
    subscribe(fn: () => void) {
      observers.add(fn);
      return () => { observers.delete(fn); };
    },
    surfaceWaits: { waiting, wait: denied, settle: denied },
    surfaceActed: denied,
    mini: { invoke: denied, request: denied },
  };
  const c = fake as unknown as Parameters<typeof SurfaceCard>[0]["c"];
  const thread = (view: Run) => (
    <div>{view.steps.map((item) => <SurfaceCard key={item.id} step={item} run={view} c={c} />)}</div>
  );

  try {
    await act(() => { render(thread(run), root); });
    expectTable(root, before.title, [["Amber", "Parked"], ["Blue", "Ready"]]);
    expect(observers.size).toBe(1);
    await act(() => {
      current = snapshot(revised);
      for (const notify of observers) notify();
      render(thread(revised), root);
    });
    expectTable(root, after.title, [["Green", "Ready"], ["White", "Parked"]]);
    expect(root.textContent).not.toContain(before.title);
    expect(root.textContent).not.toMatch(/Amber|Blue/);
    expect(waiting).toHaveBeenCalled();
    expect(denied).not.toHaveBeenCalled();
  } finally {
    await act(() => { render(null, root); });
    root.remove();
    fetch.mockRestore();
  }
  expect(observers.size).toBe(0);
  expect(denied).not.toHaveBeenCalled();
});
