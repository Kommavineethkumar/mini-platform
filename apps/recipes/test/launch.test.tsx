// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { BUILTIN } from "../src/core";
import { api } from "../src/ui/api";
import { App } from "../src/ui/App";

const refresh = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  return { ...actual, useData: () => ({ recipes: BUILTIN, routines: [], actions: [], installed: new Set(), error: null, routineError: null, refresh }) };
});

afterEach(() => { vi.restoreAllMocks(); refresh.mockClear(); });

/** Render the App as the shell opens it with `params`; returns the `view.params` command handler it registered. */
async function open(params: Record<string, unknown>) {
  let command: ((c: { name: string; args?: unknown }) => void) | undefined;
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "test", slot: "full-page", params });
  vi.spyOn(mini, "on").mockImplementation(((ev: string, cb: never) => { if (ev === "command") command = cb; return () => {}; }) as never);
  vi.spyOn(mini.kv, "set").mockResolvedValue();
  const oldUi = Object.getOwnPropertyDescriptor(mini, "ui")!;
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {} } });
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
  expect(v.root.querySelector<HTMLSelectElement>('select[aria-label="Bot / Chat selector"]')?.value).toBe("scout");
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
