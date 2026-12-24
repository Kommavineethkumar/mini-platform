// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { BUILTIN } from "../src/core";
import { api, type RoutineRow } from "../src/ui/api";
import { App } from "../src/ui/App";
import { Sidebar } from "../src/ui/Sidebar";
import { RoutineSheet } from "../src/ui/RoutineSheet";

/** The Bot / Chat select: the kit's Select names itself with a visible label, not an aria-label. */
const chatSelect = (root: ParentNode) => {
  const label = [...root.querySelectorAll("label")].find((l) => l.textContent === "Bot or chat");
  return label ? root.querySelector<HTMLSelectElement>(`select[id="${label.getAttribute("for")}"]`) : null;
};

const refresh = vi.hoisted(() => vi.fn(async () => {}));
const fixture = vi.hoisted(() => ({ routines: [] as RoutineRow[] }));
vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  return { ...actual, useData: () => ({ recipes: BUILTIN, routines: fixture.routines, actions: [], installed: new Set(), error: null, routineError: null, refresh }) };
});

afterEach(() => { vi.restoreAllMocks(); refresh.mockClear(); fixture.routines = []; });

/** Render the App as the shell opens it with `params`; returns the `view.params` command handler it registered. */
async function open(params: Record<string, unknown>) {
  let command: ((c: { name: string; args?: unknown }) => void) | undefined;
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "test", slot: "full-page", params });
  vi.spyOn(mini, "on").mockImplementation(((ev: string, cb: never) => { if (ev === "command") command = cb; return () => {}; }) as never);
  vi.spyOn(mini.kv, "set").mockResolvedValue();
  const oldUi = Object.getOwnPropertyDescriptor(mini, "ui")!;
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast() {} } });
  vi.spyOn(mini, "call").mockResolvedValue({ conversations: [{ id: "scout", title: "Scout", bot: true }] });
  const root = document.createElement("div"); document.body.append(root);
  await act(() => render(<App />, root));
  return {
    root, command: (c: { name: string; args?: unknown }) => act(() => command?.(c)),
    close: async () => { await act(() => render(null, root)); root.remove(); Object.defineProperty(mini, "ui", oldUi); },
  };
}

it("opens the blueprint from initial view parameters", async () => {
  const v = await open({ conversationId: "scout", label: "Release", prompt: "Check release", schedule: "Daily 08:30" });
  expect(chatSelect(v.root)?.value).toBe("scout");
  expect(v.root.querySelector("textarea")?.value).toBe("Check release");
  expect([...v.root.querySelectorAll("input")].map((i) => i.value)).toEqual(expect.arrayContaining(["Release", "08:30"]));
  await v.close();
});

it("starts the sheet in the bot's own mode, so an Ask bot is not quietly made Read only", async () => {
  const v = await open({ conversationId: "scout", bot: true, mode: "ask", schedule: "Every hour" });
  const mode = [...v.root.querySelectorAll("select")].find((s) => [...s.options].some((o) => o.value === "read"));
  expect(mode?.value).toBe("ask");
  await v.close();
});

it("an Open in Recipes for a recipe this view has not loaded yet reads the list again", async () => {
  const v = await open({});
  const before = refresh.mock.calls.length;
  await v.command({ name: "view.params", args: { recipeId: "weekly-summary-1x2" } });
  expect(refresh.mock.calls.length).toBe(before + 1);
  await v.command({ name: "view.params", args: { tab: "routines" } });
  expect(refresh.mock.calls.length).toBe(before + 1); // other hand-offs need no reload
  await v.close();
});


it("prefills Browser inputs on cold launch and waits for Run", async () => {
  const run = vi.spyOn(api, "run").mockResolvedValue({ status: "ok", summary: "Done", steps: [] } as never);
  const v = await open({ recipeId: "summarise-page", inputs: { url: "https://example.org/cold" } });
  expect(v.root.querySelector<HTMLInputElement>('input[type="url"]')?.value).toBe("https://example.org/cold");
  expect(run).not.toHaveBeenCalled();
  await act(() => [...v.root.querySelectorAll("button")].find((b) => b.textContent === "Run")!.click());
  expect(run).toHaveBeenCalledWith("summarise-page", { url: "https://example.org/cold" }, false);
  await v.close();
});

it.each(["direct", "wrapped"])("updates Browser inputs on a %s warm handoff, including the same recipe", async (shape) => {
  const run = vi.spyOn(api, "run");
  const v = await open({});
  for (const url of ["https://example.org/first", "https://example.org/second"]) {
    const params = { recipeId: "summarise-page", inputs: { url } };
    await v.command({ name: "view.params", args: shape === "wrapped" ? { params } : params });
    expect(v.root.querySelector<HTMLInputElement>('input[type="url"]')?.value).toBe(url);
  }
  await v.command({ name: "view.params", args: { params: { inputs: { url: "https://example.org/inputs-only" } } } });
  expect(v.root.querySelector<HTMLInputElement>('input[type="url"]')?.value).toBe("https://example.org/inputs-only");
  expect(run).not.toHaveBeenCalled();
  await v.close();
});

it("keeps a newly opened recipe in view when an earlier editor save finishes", async () => {
  let finish!: (saved: Awaited<ReturnType<typeof api.save>>) => void;
  const held = new Promise<Awaited<ReturnType<typeof api.save>>>(resolve => { finish = resolve; });
  const save = vi.spyOn(api, "save").mockReturnValue(held);
  const original = BUILTIN.find(r => r.id === "summarise-page");
  if (!original) throw new Error("Missing the summarize recipe");
  const v = await open({ recipeId: original.id, inputs: { url: "https://example.org/first" } });
  const button = (label: string) => {
    const b = [...v.root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === label);
    if (!b) throw new Error(`Missing button ${label}`);
    return b;
  };
  try {
    await act(() => v.root.querySelector<HTMLButtonElement>('button[aria-label="More for this recipe"]')?.click());
    await act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((m) => m.textContent === "Edit")?.click());
    await act(() => button("Save").click());
    expect(save).toHaveBeenCalledTimes(1);
    await v.command({ name: "view.params", args: { recipeId: "daily-standup" } });
    expect(v.root.querySelector('[role="dialog"][aria-label="Recipe Daily standup note"]')).not.toBeNull();
    const refreshed = refresh.mock.calls.length;
    await act(async () => { finish(original); await held; });
    expect(v.root.querySelector('[role="dialog"][aria-label="Recipe Daily standup note"]')).not.toBeNull();
    expect(v.root.querySelector('input[type="url"]')).toBeNull();
    expect(refresh.mock.calls.length).toBe(refreshed + 1);
    expect(save).toHaveBeenCalledTimes(1);
  } finally {
    finish(original);
    await v.close();
  }
});

it("runs the latest recipe input and checkbox choice before repaint", async () => {
  const run = vi.spyOn(api, "run").mockResolvedValue({ status: "ok", summary: "Done", steps: [] } as never);
  const v = await open({ recipeId: "summarise-page", inputs: { url: "https://example.org/old" } });
  try {
    const input = v.root.querySelector<HTMLInputElement>('input[type="url"]');
    const background = v.root.querySelector<HTMLInputElement>('input[type="checkbox"]');
    const button = [...v.root.querySelectorAll("button")].find(b => b.textContent === "Run");
    if (!input || !background || !button) throw new Error("Missing recipe controls");
    await act(() => {
      input.value = "https://example.org/latest";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      background.checked = true;
      background.dispatchEvent(new Event("change", { bubbles: true }));
      button.click(); button.click();
    });
    expect(run).toHaveBeenCalledExactlyOnceWith("summarise-page", { url: "https://example.org/latest" }, true);
  } finally { await v.close(); }
});

it("starts a recipe only once when Run is clicked twice before repaint", async () => {
  const out: Awaited<ReturnType<typeof api.run>> = { id: "fixture", recipeId: "summarise-page", at: 1, durationMs: 1, via: "manual", status: "ok", summary: "Fixture complete", steps: [] };
  let finish!: () => void;
  const run = vi.spyOn(api, "run").mockImplementation(() => new Promise(resolve => {
    finish = () => resolve(out);
  }));
  const v = await open({ recipeId: "summarise-page", inputs: { url: "https://example.org/fixture" } });
  try {
    const button = [...v.root.querySelectorAll("button")].find(b => b.textContent === "Run")!;
    await act(() => { button.click(); button.click(); });
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith("summarise-page", { url: "https://example.org/fixture" }, false);
    expect([...v.root.querySelectorAll("button")].find(b => b.textContent === "Running…")?.disabled).toBe(true);
    await act(async () => { finish(); });
    expect(v.root.textContent).toContain("Fixture complete");
  } finally {
    await act(async () => { finish?.(); });
    await v.close();
  }
});

it("keeps each sidebar recipe busy until its own run finishes", async () => {
  vi.spyOn(mini, "context", "get").mockReturnValue({ account: "fixture", workspace: "fixture/work" } as never);
  const oldUi = Object.getOwnPropertyDescriptor(mini, "ui")!;
  Object.defineProperty(mini, "ui", { configurable: true, value: { toast() {} } });
  const pending = new Map<string, () => void>();
  const run = vi.spyOn(api, "run").mockImplementation(id => new Promise(resolve => {
    pending.set(id, () => resolve({ id, recipeId: id, at: 1, durationMs: 1, via: "manual", status: "ok", summary: "Finished", steps: [] }));
  }));
  const root = document.createElement("div");
  document.body.append(root);
  try {
    await act(() => render(<Sidebar />, root));
    const notes = root.querySelector<HTMLButtonElement>('button[aria-label="Run Daily standup note"]')!;
    const page = root.querySelector<HTMLButtonElement>('button[aria-label="Run Summarise this page into a note"]')!;
    await act(() => { notes.click(); notes.click(); page.click(); });
    expect(run.mock.calls.map(([id]) => id)).toEqual(["daily-standup", "summarise-page"]);
    expect(notes.disabled).toBe(true);
    expect(page.disabled).toBe(true);
    await act(async () => { pending.get("summarise-page")!(); });
    expect(page.disabled).toBe(false);
    expect(notes.disabled).toBe(true);
    await act(async () => { pending.get("daily-standup")!(); });
    expect(notes.disabled).toBe(false);
  } finally {
    await act(async () => { for (const done of pending.values()) done(); render(null, root); });
    root.remove();
    Object.defineProperty(mini, "ui", oldUi);
  }
});

it("lets the user retry a failed recipe without retrying it automatically", async () => {
  const run = vi.spyOn(api, "run").mockRejectedValueOnce(new Error("Fixture failed")).mockResolvedValueOnce({
    id: "retry", recipeId: "summarise-page", at: 1, durationMs: 1, via: "manual", status: "ok", summary: "Fixture worked on retry", steps: [],
  });
  const v = await open({ recipeId: "summarise-page", inputs: { url: "https://example.org/fixture" } });
  const button = () => [...v.root.querySelectorAll("button")].find(b => b.textContent === "Run")!;
  try {
    await act(async () => { button().click(); });
    await vi.waitFor(() => expect(v.root.querySelector('[role="alert"]')?.textContent).toBe("Fixture failed"));
    expect(run).toHaveBeenCalledTimes(1);
    expect(button().disabled).toBe(false);
    await act(async () => { button().click(); });
    await vi.waitFor(() => expect(v.root.textContent).toContain("Fixture worked on retry"));
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[1]).toEqual(run.mock.calls[0]);
  } finally {
    await v.close();
  }
});


it("starts each routine at most once while its row is waiting for a result", async () => {
  fixture.routines = ["first", "second"].map<RoutineRow>(id => ({ id, recipeId: "summarise-page", label: id, inputs: {}, schedule: { kind: "hours", every: 1 },
    tzOffsetMinutes: 0, enabled: true, catchUp: false, createdAt: 1, updatedAt: 1, history: [], allow: [], notify: "none" }));
  let finish!: () => void;
  const pending = new Promise<Awaited<ReturnType<typeof api.runNow>>>(resolve => { finish = () => resolve({ started: true }); });
  const run = vi.spyOn(api, "runNow").mockReturnValueOnce(pending).mockResolvedValue({ started: true });
  const v = await open({ tab: "routines" });
  const row = (i: number) => v.root.querySelectorAll(".rc-row").item(i);
  const button = (i: number) => {
    const runNow = [...row(i).querySelectorAll("button")].find(b => b.textContent === "Run now");
    if (!runNow) throw new Error(`Missing Run now button in routine row ${i}`);
    return runNow;
  };
  try {
    const first = button(0), second = button(1);
    await act(() => { first.click(); first.click(); second.click(); });
    expect(run.mock.calls).toEqual([["first"], ["second"]]);
    await vi.waitFor(() => expect(button(1).disabled).toBe(false));
    const stillRunning = [...row(0).querySelectorAll("button")].find(b => b.textContent === "Running…");
    expect(stillRunning?.disabled).toBe(true);
    await act(async () => { finish(); await pending; });
    await vi.waitFor(() => expect(button(0).disabled).toBe(false));
    await act(() => button(0).click());
    expect(run.mock.calls).toEqual([["first"], ["second"], ["first"]]);
  } finally {
    finish();
    await v.close();
  }
});

it("claims one routine save before a same-turn Run now click", async () => {
  let reject!: (cause: Error) => void;
  const pending = new Promise<never>((_, no) => { reject = no; });
  void pending.catch(() => {});
  vi.spyOn(mini, "settings", "get").mockReturnValue({});
  const save = vi.spyOn(api, "saveRoutine").mockReturnValue(pending);
  const fire = vi.spyOn(api, "fire").mockRejectedValue(new Error("Fixture only; no routine ran"));
  vi.spyOn(api, "bots").mockResolvedValue([]);
  const onClose = vi.fn(), onSaved = vi.fn();
  const root = document.createElement("div");
  document.body.append(root);
  const recipe = BUILTIN.find((r) => r.id === "summarise-page")!;
  const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label)!;
  try {
    await act(() => render(<RoutineSheet recipe={recipe} presetInputs={{ url: "https://example.org/fixture" }}
      actions={[]} installed={new Set()} onClose={onClose} onSaved={onSaved} />, root));
    const name = root.querySelector<HTMLInputElement>('input[type="text"]')!;
    await act(() => { name.value = "Fixture review"; name.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => { button("Save").click(); button("Run now").click(); });
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ label: "Fixture review" }));
    expect(fire).not.toHaveBeenCalled();
    await act(async () => { reject(new Error("Fixture refused the save")); });
    expect(fire).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(name.value).toBe("Fixture review");
    expect(root.textContent).toContain("Fixture refused the save");
    expect(button("Save").disabled).toBe(false);
  } finally {
    await act(async () => { render(null, root); reject(new Error("Fixture cleanup")); });
    root.remove();
  }
});

it.each(["Delete routine", "Save"])("keeps routine actions exclusive when %s is pressed first", async (first) => {
  let refuse!: (cause: Error) => void;
  const pending = new Promise<never>((_, reject) => { refuse = reject; });
  void pending.catch(() => {});
  vi.spyOn(mini, "settings", "get").mockReturnValue({});
  vi.spyOn(api, "bots").mockResolvedValue([]);
  const removing = first === "Delete routine";
  const remove = vi.spyOn(api, "removeRoutine").mockImplementation(async () => {
    if (removing) return pending;
    throw new Error("Fixture only");
  });
  const save = vi.spyOn(api, "saveRoutine").mockImplementation(async () => {
    if (!removing) return pending;
    throw new Error("Fixture only");
  });
  const onClose = vi.fn(), onSaved = vi.fn();
  const root = document.createElement("div");
  document.body.append(root);
  const recipe = BUILTIN.find((r) => r.id === "summarise-page")!;
  const routine = {
    id: "fixture-routine", recipeId: recipe.id, label: "Fixture review", createdAt: 1, updatedAt: 1,
    enabled: true, catchUp: false, schedule: { kind: "daily" as const, at: "09:30" }, tzOffsetMinutes: 0,
    inputs: { url: "https://example.org/fixture" }, notify: "none" as const, history: [], allow: [],
  };
  const button = (label: string) => [...root.querySelectorAll("button")].find((b) =>
    b.textContent?.trim() === label || b.getAttribute("aria-label") === label)!;
  try {
    await act(() => render(<RoutineSheet recipe={recipe} routine={routine} actions={[]} installed={new Set()}
      onClose={onClose} onSaved={onSaved} />, root));
    await act(() => { button(first).click(); button("Delete routine").click(); button("Save").click(); });
    expect(remove).toHaveBeenCalledTimes(removing ? 1 : 0);
    expect(save).toHaveBeenCalledTimes(removing ? 0 : 1);
    expect(button(removing ? "Deleting routine…" : "Delete routine").disabled).toBe(true);
    expect(button(removing ? "Save" : "Saving…").disabled).toBe(true);
    await act(async () => { refuse(new Error("Fixture refused the action")); await pending.catch(() => {}); });
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toBe("Fixture refused the action"));
    expect(root.querySelector<HTMLInputElement>('input[type="text"]')?.value).toBe("Fixture review");
    expect(button("Delete routine").disabled).toBe(false);
    expect(button("Save").disabled).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  } finally {
    await act(async () => { refuse(new Error("Fixture cleanup")); render(null, root); });
    root.remove();
  }
});

it("retires all old routine controls as soon as the sheet closes", async () => {
  const refused = new Error("Fixture refused");
  vi.spyOn(mini, "settings", "get").mockReturnValue({});
  vi.spyOn(api, "bots").mockResolvedValue([]);
  const save = vi.spyOn(api, "saveRoutine").mockRejectedValue(refused);
  const fire = vi.spyOn(api, "fire").mockRejectedValue(refused);
  const remove = vi.spyOn(api, "removeRoutine").mockRejectedValue(refused);
  const close = vi.fn(), saved = vi.fn();
  const root = document.body.appendChild(document.createElement("div"));
  const recipe = BUILTIN.find(r => r.id === "summarise-page");
  if (!recipe) throw new Error("Missing recipe fixture");
  const routine = {
    id: "fixture-routine", recipeId: recipe.id, label: "Fixture review", createdAt: 1, updatedAt: 1,
    enabled: true, catchUp: false, schedule: { kind: "daily" as const, at: "09:30" }, tzOffsetMinutes: 0,
    inputs: { url: "https://example.org/fixture" }, notify: "none" as const, history: [], allow: [],
  };
  const button = (label: string) => {
    const found = [...root.querySelectorAll("button")].find(b => b.getAttribute("aria-label") === label || b.textContent?.trim() === label);
    if (!found) throw new Error(`Missing button: ${label}`);
    return found;
  };
  const show = (key: string) => act(() => render(<RoutineSheet key={key} recipe={recipe} routine={routine}
    actions={[]} installed={new Set()} onClose={close} onSaved={saved} />, root));
  try {
    await show("first");
    await act(async () => {
      button("Close").click();
      button("Run now").click();
      button("Save").click();
      button("Delete routine").click();
      button("Close").click();
    });
    expect(close).toHaveBeenCalledTimes(1);
    expect(save).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(fire).not.toHaveBeenCalled();
    expect(saved).not.toHaveBeenCalled();
    await show("fresh");
    await act(async () => { button("Save").click(); });
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: routine.id, label: routine.label }));
    expect(root.querySelector('[role="alert"]')?.textContent).toBe(refused.message);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["name", "input"] as const)("waits for composed routine %s before Save or Run now", async field => {
  vi.spyOn(mini, "settings", "get").mockReturnValue({});
  vi.spyOn(api, "bots").mockResolvedValue([]);
  const save = vi.spyOn(api, "saveRoutine").mockRejectedValue(new Error("Synthetic save reply"));
  const fire = vi.spyOn(api, "fire").mockRejectedValue(new Error("No real routine"));
  const root = document.body.appendChild(document.createElement("div"));
  const [recipe] = BUILTIN.filter((r) => r.id === "summarise-page").map((r) => ({ ...r, inputs: [{ name: "title", label: "Title", type: "text" as const, required: true }] }));
  const button = (label: string) => {
    const found = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!found) throw new Error(`Missing button: ${label}`);
    return found;
  };
  try {
    await act(() => render(<RoutineSheet recipe={recipe} presetInputs={{ title: "Original" }}
      actions={[]} installed={new Set()} onClose={() => {}} onSaved={() => {}} />, root));
    const label = [...root.querySelectorAll("label")].find(l => l.textContent === (field === "name" ? "Name" : "Title"));
    const input = root.querySelector<HTMLInputElement>(`input[id="${label?.htmlFor}"]`);
    if (!input) throw new Error("Missing routine text field");
    await act(() => {
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      input.value = "ka";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      button("Run now").click(); button("Save").click();
    });
    expect(save).not.toHaveBeenCalled();
    expect(fire).not.toHaveBeenCalled();
    await act(() => {
      input.value = "確認";
      input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      expect(save).not.toHaveBeenCalled();
      button("Save").click(); button("Run now").click();
    });
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(field === "name" ? { label: "確認" } : { inputs: { title: "確認" } }));
    expect(fire).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
