// @vitest-environment happy-dom
// Flow TAB-30: Recipes puts its running and recently run recipes in Mini's sidebar, titles only, and keeps them in step.
import { describe, expect, it, vi } from "vitest";
import { render, h } from "preact";
import { act } from "preact/test-utils";
import { mini } from "@mini/sdk";
import { useSidebarRows } from "../src/ui/sidebarRows";
import type { SidebarEntry } from "@mini/types";
import type { WorkerCtx } from "@mini/sdk/worker";
import { KEY } from "../src/core";
import { RECENT_IN_SIDEBAR, RUNNING_IN_SIDEBAR, RUNNING_STALE_MS, isLive, outcomeWord, recipeEntries, recipeOfRow, rowId } from "../src/sidebar";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const titles: Record<string, string> = { a: "Pad Thai", b: "Standup", c: "Watch a page", d: "D", e: "E", f: "F", g: "G" };
const titleOf = (id: string) => titles[id];

describe("recipe rows (pure)", () => {
  it("names a recipe's row and reads it back; other ids are not rows", () => {
    expect(rowId("watch-page")).toBe("recipe:watch-page");
    expect(recipeOfRow("recipe:watch-page")).toBe("watch-page");
    expect(recipeOfRow("recipe:")).toBeUndefined();
    expect(recipeOfRow("n_1")).toBeUndefined();
    expect(recipeOfRow(7)).toBeUndefined();
  });

  it("running recipes first with a spinner, then recently run ones, one row per recipe, newest first", () => {
    const now = 1_000_000;
    const e = recipeEntries(
      [
        { recipeId: "b", at: now - 50, status: "ok" },
        { recipeId: "a", at: now - 40, status: "error" }, // running now: its running row wins
        { recipeId: "c", at: now - 30, status: "handoff" },
        { recipeId: "b", at: now - 100, status: "error" }, // older run of b: one row
        { recipeId: "c", at: now - 10, status: "skipped" }, // a skipped run is not a run
        { recipeId: "gone", at: now - 5, status: "ok" }, // deleted recipe: no row
      ],
      [{ runId: "r1", recipeId: "a", at: now - 20 }],
      titleOf,
      now,
    );
    expect(e).toEqual([
      { id: "recipe:a", kind: "item", title: "Pad Thai", subtitle: "Running", lastActiveAt: now - 20, state: { loading: true } },
      { id: "recipe:c", kind: "item", title: "Watch a page", subtitle: "Handed to the Agent", lastActiveAt: now - 30 },
      { id: "recipe:b", kind: "item", title: "Standup", subtitle: "Ran", lastActiveAt: now - 50 },
    ]);
  });

  it("keeps a handful, drops stale running marks, and never carries a run's own words", () => {
    const now = 5_000_000;
    const runs = ["a", "b", "c", "d", "e", "f", "g"].map((recipeId, i) => ({ recipeId, at: now - i * 10, status: "partial" as const, summary: "secret summary", prompt: "secret prompt" }));
    const e = recipeEntries(runs, [{ runId: "old", recipeId: "g", at: now - RUNNING_STALE_MS }], titleOf, now);
    expect(e.map((x) => x.id)).toEqual(["recipe:a", "recipe:b", "recipe:c", "recipe:d", "recipe:e"]);
    expect(e).toHaveLength(RECENT_IN_SIDEBAR);
    expect(e.every((x) => x.subtitle === "Partly done" && !x.state)).toBe(true);
    expect(JSON.stringify(e)).not.toContain("secret");
    const many = Array.from({ length: 8 }, (_, i) => ({ runId: `r${i}`, recipeId: "abcdefg".charAt(i % 7), at: now - i }));
    expect(recipeEntries([], many, titleOf, now).filter((x) => x.state?.loading)).toHaveLength(RUNNING_IN_SIDEBAR);
    expect(isLive({ runId: "x", recipeId: "a", at: now - RUNNING_STALE_MS + 1 }, now)).toBe(true);
    expect(isLive({ runId: "x", recipeId: "a", at: now + 120_000 }, now)).toBe(false);
    expect([outcomeWord("ok"), outcomeWord("error"), outcomeWord("skipped")]).toEqual(["Ran", "Did not finish", undefined]);
  });
});

/** A fake worker ctx that answers `shell.sidebar` over `rows` and keeps the worker's rows after each publish. */
function withSidebar(opts: Parameters<typeof fakeCtx>[0] = {}, rows: SidebarEntry[] = []) {
  const f = fakeCtx(opts);
  const published: SidebarEntry[][] = [];
  const base = f.ctx.cap.bind(f.ctx);
  f.ctx.cap = (async (capability: string, op: string, args?: unknown) => {
    if (capability === "shell.sidebar") {
      const { entries = [], ids = [] } = (args ?? {}) as { entries?: SidebarEntry[]; ids?: string[] };
      // Each publish starts with a list, and changes only the rows as they are from there.
      if (op === "list") published.push([...(published.at(-1) ?? rows)]);
      const now = published.at(-1);
      if (!now || !["list", "remove", "upsert"].includes(op)) throw new Error(`unexpected ${op}`);
      const out = new Set([...ids, ...entries.map((e) => e.id)]);
      if (op !== "list") now.splice(0, now.length, ...now.filter((r) => !out.has(r.id)), ...structuredClone(entries));
      return { entries: structuredClone(now) };
    }
    return base(capability, op, args);
  }) as WorkerCtx["cap"];
  return { ...f, published };
}

const NOTES = [{ id: "notes.create.v1", appId: "dev.mini.notes", sideEffect: "local" }];
const CAPTURE = { title: "Quick capture", prompt: "", steps: [{ action: "notes.create.v1", input: { text: "{{text}}" } }], actions: ["notes.create.v1"], inputs: [{ name: "text", label: "Text", type: "text", required: true }] };

describe("the worker publishes recipe rows", () => {
  it("shows a run as Running while its steps go, then how it went; the running mark is gone after", async () => {
    let during: SidebarEntry[] | undefined;
    const c = withSidebar({ actions: NOTES, invoke: () => { during = c.published.at(-1); return { id: "n_1" }; } });
    await worker["recipes.save.v1"]({ recipe: CAPTURE as never }, c.ctx);
    expect(c.published.at(-1)).toEqual([]); // nothing run yet
    await worker["recipes.run.v1"]({ id: "quick-capture", inputs: { text: "oat milk" } }, c.ctx);
    expect(during).toEqual([expect.objectContaining({ id: "recipe:quick-capture", title: "Quick capture", subtitle: "Running", state: { loading: true } })]);
    expect(c.published.at(-1)).toEqual([{ id: "recipe:quick-capture", kind: "item", title: "Quick capture", subtitle: "Ran", lastActiveAt: expect.any(Number) }]);
    expect([...c.store.keys()].filter((k) => k.startsWith(KEY.running))).toEqual([]);
    // Only the title and a fixed word: the input typed for the run never reaches the sidebar.
    expect(JSON.stringify(c.published)).not.toContain("oat milk");
    // A new title shows on its row; deleting the recipe takes the row away.
    await worker["recipes.save.v1"]({ recipe: { ...CAPTURE, id: "quick-capture", title: "Capture fast" } as never }, c.ctx);
    expect(c.published.at(-1)?.map((x) => x.title)).toEqual(["Capture fast"]);
    await worker["recipes.delete.v1"]({ id: "quick-capture" }, c.ctx);
    expect(c.published.at(-1)).toEqual([]);
  });

  it("leaves the rows of recipes not saved yet, which the views publish", async () => {
    const draft: SidebarEntry = { id: "draft:new:d_1", kind: "item", title: "Weekly menu", subtitle: "Not saved yet", ownerInstance: "v1" };
    const old: SidebarEntry = { id: "recipe:gone", kind: "item", title: "Gone", subtitle: "Ran" };
    const c = withSidebar({ actions: NOTES, invoke: () => ({ id: "n_1" }) }, [draft, old]);
    await worker["recipes.save.v1"]({ recipe: CAPTURE as never }, c.ctx);
    expect(c.published.at(-1)).toEqual([draft]);
    await worker["recipes.run.v1"]({ id: "quick-capture", inputs: { text: "x" } }, c.ctx);
    expect(c.published.at(-1)?.map((r) => r.id)).toEqual(["draft:new:d_1", "recipe:quick-capture"]);
  });

  it("a run that throws mid-way still clears its Running row", async () => {
    const c = withSidebar({ actions: NOTES, invoke: () => ({}) });
    await worker["recipes.save.v1"]({ recipe: CAPTURE as never }, c.ctx);
    const cap = c.ctx.cap;
    c.ctx.cap = (async (capability: string, op: string, args?: unknown) => {
      if (capability === "actions.invoke" && op === "list") throw new Error("the host went away");
      return cap(capability, op, args);
    }) as WorkerCtx["cap"];
    await expect(worker["recipes.run.v1"]({ id: "quick-capture", inputs: { text: "x" } }, c.ctx)).rejects.toThrow("the host went away");
    expect(c.published.at(-2)?.[0]).toMatchObject({ id: "recipe:quick-capture", state: { loading: true } });
    expect(c.published.at(-1)).toEqual([]);
    expect([...c.store.keys()].filter((k) => k.startsWith(KEY.running))).toEqual([]);
  });

  it("a routine's runs show too, and a heartbeat (no recipe) publishes nothing", async () => {
    const c = withSidebar({
      actions: [{ id: "browser.navigate.v1", appId: "dev.mini.browser", sideEffect: "external" }, { id: "browser.page.compare.v1", appId: "dev.mini.browser", sideEffect: "local" }],
      invoke: (action) => (action === "browser.navigate.v1" ? { tabId: "tab1" } : { baseline: true }),
    });
    const { routine } = await worker["recipes.routine.create.v1"]({ recipeId: "watch-page", inputs: { url: "https://example.com", watchId: "news" }, every: "1h" }, c.ctx);
    await worker["recipes.routine.fire.v1"]({ routineId: routine.id }, c.ctx);
    const rows = c.published.at(-1);
    expect(rows).toEqual([expect.objectContaining({ id: "recipe:watch-page", kind: "item", subtitle: "Ran" })]);
    const before = c.published.length;
    const { routine: hb } = await worker["recipes.routine.create.v1"]({ conversationId: "conv_1", prompt: "Check", every: "1h" }, c.ctx);
    await Promise.resolve(worker["recipes.routine.fire.v1"]({ routineId: hb.id }, c.ctx)).catch(() => undefined);
    await worker["recipes.routine.delete.v1"]({ id: hb.id }, c.ctx);
    expect(c.published.length).toBe(before);
    // Deleting the recipe routine takes its runs, and so its row, away.
    await worker["recipes.routine.delete.v1"]({ id: routine.id }, c.ctx);
    expect(c.published.at(-1)).toEqual([]);
  });

  it("drops a running mark left by a run that never ended, and never fails a run when the sidebar is missing", async () => {
    const c = withSidebar({ actions: NOTES, invoke: () => ({ id: "n_1" }) });
    c.store.set(`${KEY.running}run_old`, { runId: "run_old", recipeId: "standup", at: Date.now() - RUNNING_STALE_MS - 1 });
    await worker["recipes.save.v1"]({ recipe: CAPTURE as never }, c.ctx);
    expect(c.store.has(`${KEY.running}run_old`)).toBe(false);
    expect(c.published.at(-1)).toEqual([]);
    const bare = fakeCtx({ actions: NOTES, invoke: () => ({ id: "n_1" }) }); // no shell.sidebar: every call throws
    await worker["recipes.save.v1"]({ recipe: CAPTURE as never }, bare.ctx);
    await expect(worker["recipes.run.v1"]({ id: "quick-capture", inputs: { text: "x" } }, bare.ctx)).resolves.toMatchObject({ status: "ok" });
  });

  it("declares the sidebar with private rows, so the lock screen and Presenting show a placeholder (CONTRACT § 3.4)", async () => {
    const { readFileSync } = await import("node:fs");
    const m = JSON.parse(readFileSync("manifest.json", "utf8")) as { capabilities: { id: string; privacy?: string }[]; actions: { id: string }[] };
    expect(m.capabilities.find((x) => x.id === "shell.sidebar")?.privacy).toBe("private");
    expect(m.capabilities.find((x) => x.id === "shell.sidebar")).toMatchObject({ create: "New recipe" }); // the plus on Recipes' row
  });
});

it("does not publish stale running-row cleanup from a closed Recipes view", async () => {
  const cleaned: SidebarEntry = { id: "recipe:daily-standup", kind: "item", title: "Standup", lastActiveAt: Date.now() - RUNNING_STALE_MS - 1 };
  const rows: SidebarEntry[] = [{ ...cleaned, state: { loading: true }, subtitle: "Running" }];
  let finish!: () => void;
  const pending = new Promise<SidebarEntry[]>(resolve => { finish = () => resolve(rows); });
  const list = vi.fn().mockReturnValueOnce(pending).mockResolvedValueOnce(rows);
  const upsert = vi.fn().mockResolvedValue(1);
  const oldSidebar = Object.getOwnPropertyDescriptor(mini, "sidebar");
  if (!oldSidebar) throw new Error("Missing sidebar descriptor");
  Object.defineProperty(mini, "sidebar", { configurable: true, value: { list, upsert, on: () => () => {} } });
  const root = document.body.appendChild(document.createElement("div"));
  const View = () => { useSidebarRows(() => {}); return null; };
  try {
    await act(() => render(h(View, {}), root));
    await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(1));
    await act(() => render(null, root));
    await act(async () => { finish(); await pending; });
    expect(upsert).not.toHaveBeenCalled();
    await act(() => render(h(View, {}), root));
    await vi.waitFor(() => expect(upsert).toHaveBeenCalledExactlyOnceWith([cleaned]));
  } finally { finish(); await act(() => render(null, root)); root.remove(); Object.defineProperty(mini, "sidebar", oldSidebar); }
});
